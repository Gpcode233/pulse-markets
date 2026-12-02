/**
 * Talks to the deployed pulse_markets program. Everything shown in the app is read
 * from chain here; nothing is invented on the client.
 */
import { BN, BorshCoder, type Idl } from "@anchor-lang/core";
import {
  AccountLayout, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction, type AccountInfo,
} from "@solana/web3.js";
import rawIdl from "@/idl/pulse_markets.json";
import type { Pool, Side, Status } from "@/lib/pmAmm";

export const IDL = rawIdl as unknown as Idl;
export const PROGRAM_ID = new PublicKey(IDL.address);
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
/**
 * Collateral mint. Defaults to the PREDICT pm-AMM devnet mock USDC (6 decimals), which has a public faucet,
 * so the same token works on Pulse's own program and on the PREDICT pm-AMM.
 */
export const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT || "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** Optional allow-list of market creators, comma separated. Empty shows every market on the USDC mint. */
export const CREATORS = (process.env.NEXT_PUBLIC_MARKET_CREATORS || "")
  .split(",").map((s) => s.trim()).filter(Boolean).map((s) => new PublicKey(s));
export const CLUSTER = process.env.NEXT_PUBLIC_CLUSTER || "devnet";

const coder = new BorshCoder(IDL);
const UNIT = 1e6;

export interface Market {
  address: PublicKey;
  creator: PublicKey;
  slug: string;
  mint: PublicKey;
  settlement: "pyth" | "reporter";
  /** Pyth feed id (hex) or reporter address (base58). */
  oracle: string;
  comparator: "atOrBelow" | "atOrAbove";
  /** Threshold in real units, e.g. 142.8 for $142.80. */
  threshold: number;
  thresholdExpo: number;
  disputeSecs: number;
  proposedAt: number; // ms, 0 if none
  reading: number | null;
  status: Status;
  pool: Pool;
}

export interface Holding {
  address: PublicKey;
  market: PublicKey;
  yes: number;
  no: number;
  lp: number;
}

/**
 * BN to number, read from its 26-bit words. bn.js can return a corrupt string from
 * `toString()` on freshly decoded multi-word values, so never go through text.
 */
export function num(x: BN | number): number {
  if (typeof x === "number") return x;
  const b = x as unknown as { words: number[]; length: number; negative: number };
  let v = 0;
  for (let i = b.length - 1; i >= 0; i--) v = v * 67_108_864 + (b.words[i] ?? 0);
  return b.negative ? -v : v;
}
const variant = (e: Record<string, unknown>) => Object.keys(e)[0].toLowerCase();
const pow10 = (e: number) => Math.pow(10, e);

/** Market ids are "kind:subject", then a NUL and a nonce so ids can repeat. */
export function slugOf(id: number[] | Uint8Array): string {
  const b = Buffer.from(id);
  const end = b.indexOf(0);
  return b.subarray(0, end < 0 ? b.length : end).toString("utf8");
}

export function marketId(slug: string): Buffer {
  const s = Buffer.from(slug, "utf8");
  if (s.length > 11) throw new Error(`Market slug "${slug}" is over 11 bytes`);
  const id = Buffer.alloc(16);
  s.copy(id);
  globalThis.crypto.getRandomValues(id.subarray(12));
  return id;
}

const STATUS: Record<string, Status> = { active: "active", proposed: "proposed", yeswon: "yes", nowon: "no", void: "void" };

export function decodeMarket(address: PublicKey, data: Buffer): Market {
  const m = coder.accounts.decode("Market", data);
  const expo = m.threshold_expo as number;
  const status = STATUS[variant(m.status)];
  const settlement = variant(m.source) === "pyth" ? "pyth" : "reporter";
  const oracle = Buffer.from(m.oracle as number[]);
  return {
    address,
    creator: m.creator,
    slug: slugOf(m.market_id as number[]),
    mint: m.usdc_mint,
    settlement,
    oracle: settlement === "pyth" ? oracle.toString("hex") : new PublicKey(oracle).toBase58(),
    comparator: variant(m.comparator) === "atorbelow" ? "atOrBelow" : "atOrAbove",
    threshold: num(m.threshold) * pow10(expo),
    thresholdExpo: expo,
    disputeSecs: num(m.dispute_secs),
    proposedAt: num(m.proposed_at) * 1000,
    reading: status === "active" ? null : num(m.reading) * pow10(m.reading_expo),
    status,
    pool: {
      startTs: num(m.start_ts) * 1000,
      closeTs: num(m.close_ts) * 1000,
      expiryTs: num(m.expiry_ts) * 1000,
      feeBps: m.fee_bps,
      openPrice: m.open_price_ppm / 1e6,
      lBase: num(m.l_base) / UNIT,
      lNow: num(m.l_now) / UNIT,
      yes: num(m.yes_reserve) / UNIT,
      no: num(m.no_reserve) / UNIT,
      yesIdle: num(m.yes_idle) / UNIT,
      noIdle: num(m.no_idle) / UNIT,
      lpShares: num(m.lp_shares) / UNIT,
      collateral: num(m.collateral) / UNIT,
      status,
    },
  };
}

function decodeHolding(address: PublicKey, data: Buffer): Holding {
  const p = coder.accounts.decode("Position", data);
  return { address, market: p.market, yes: num(p.yes) / UNIT, no: num(p.no) / UNIT, lp: num(p.lp) / UNIT };
}

export async function fetchMarkets(conn: Connection): Promise<Market[]> {
  const raw = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: coder.accounts.memcmp("Market") }],
  });
  const allow = CREATORS.map((c) => c.toBase58());
  return raw
    .map(({ pubkey, account }) => {
      try { return decodeMarket(pubkey, account.data); } catch { return null; }
    })
    .filter((m): m is Market => !!m && m.mint.equals(USDC_MINT) && (!allow.length || allow.includes(m.creator.toBase58())))
    .sort((a, b) => a.pool.expiryTs - b.pool.expiryTs);
}

export async function fetchHoldings(conn: Connection, owner: PublicKey): Promise<Holding[]> {
  const raw = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: coder.accounts.memcmp("Position") }, { memcmp: { offset: 8, bytes: owner.toBase58() } }],
  });
  return raw.map(({ pubkey, account }) => decodeHolding(pubkey, account.data));
}

export async function fetchUsdc(conn: Connection, owner: PublicKey): Promise<number> {
  const info: AccountInfo<Buffer> | null = await conn.getAccountInfo(getAssociatedTokenAddressSync(USDC_MINT, owner, true));
  if (!info) return 0;
  return Number(AccountLayout.decode(info.data).amount) / UNIT;
}

// ---------------------------------------------------------------- instructions

const seed = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, PROGRAM_ID)[0];
export const positionPda = (market: PublicKey, owner: PublicKey) => seed(Buffer.from("position"), market.toBuffer(), owner.toBuffer());
export const vaultPda = (market: PublicKey) => seed(Buffer.from("vault"), market.toBuffer());

function ix(name: string, args: Record<string, unknown>, accounts: Record<string, PublicKey>): TransactionInstruction {
  const def = IDL.instructions.find((i) => i.name === name);
  if (!def) throw new Error(`Unknown instruction ${name}`);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: def.accounts.map((a: any) => {
      const pubkey = accounts[a.name];
      if (!pubkey) throw new Error(`Missing account ${name}.${a.name}`);
      return { pubkey, isSigner: !!a.signer, isWritable: !!a.writable };
    }),
    data: coder.instruction.encode(name, args),
  });
}

const units = (dollars: number, round: (n: number) => number = Math.floor) => new BN(Math.max(0, round(dollars * UNIT)).toString());
const sideArg = (s: Side) => (s === "yes" ? { Yes: {} } : { No: {} });

function trade(name: string, owner: PublicKey, m: Market, args: Record<string, unknown>): TransactionInstruction[] {
  const ata = getAssociatedTokenAddressSync(m.mint, owner, true);
  return [
    // The program pays out to this account, so make sure it exists.
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, m.mint),
    ix(name, args, {
      owner, market: m.address, position: positionPda(m.address, owner), usdc_mint: m.mint,
      vault: vaultPda(m.address), owner_usdc: ata, token_program: TOKEN_PROGRAM_ID, system_program: SystemProgram.programId,
    }),
  ];
}

export const tx = {
  buy: (o: PublicKey, m: Market, side: Side, shares: number, maxCost: number) =>
    trade("buy", o, m, { side: sideArg(side), shares: units(shares), max_cost: units(maxCost, Math.ceil) }),
  sell: (o: PublicKey, m: Market, side: Side, shares: number, minProceeds: number) =>
    trade("sell", o, m, { side: sideArg(side), shares: units(shares), min_proceeds: units(minProceeds) }),
  merge: (o: PublicKey, m: Market, amount: number) => trade("merge", o, m, { amount: units(amount) }),
  addLiquidity: (o: PublicKey, m: Market, amount: number, minLp: number) =>
    trade("add_liquidity", o, m, { amount: units(amount), min_lp: units(minLp) }),
  removeLiquidity: (o: PublicKey, m: Market, lp: number, minYes: number, minNo: number) =>
    trade("remove_liquidity", o, m, { lp: units(lp), min_yes: units(minYes), min_no: units(minNo) }),
  redeem: (o: PublicKey, m: Market) => trade("redeem", o, m, {}),
  propose: (signer: PublicKey, m: Market, reading: number) =>
    [ix("propose", { reading: new BN(Math.round(reading * pow10(-m.thresholdExpo)).toString()) }, { signer, market: m.address })],
  dispute: (signer: PublicKey, m: Market) => [ix("dispute", {}, { signer, market: m.address })],
  finalize: (signer: PublicKey, m: Market) => [ix("finalize", {}, { signer, market: m.address })],
  voidStale: (signer: PublicKey, m: Market) => [ix("void_stale", {}, { signer, market: m.address })],
  settleWithPyth: (m: Market, priceUpdate: PublicKey) => [ix("settle_with_pyth", {}, { market: m.address, price_update: priceUpdate })],
};

export interface NewMarket {
  slug: string;
  settlement: "pyth" | "reporter";
  /** 32 bytes: Pyth feed id or reporter public key. */
  oracle: Uint8Array;
  comparator: "atOrBelow" | "atOrAbove";
  /** Threshold as an integer, with its decimal exponent. */
  threshold: bigint;
  thresholdExpo: number;
  closeTs: number; // seconds
  expiryTs: number;
  disputeSecs: number;
  feeBps: number;
  /** Opening chance of Yes, 0..1. */
  openPrice: number;
  /** USDC deposit, in dollars. */
  deposit: number;
}

export function createMarket(creator: PublicKey, mint: PublicKey, a: NewMarket, openZ: number) {
  const id = marketId(a.slug);
  const market = seed(Buffer.from("market"), creator.toBuffer(), id);
  const ixn = ix("create_market", {
    market_id: [...id],
    args: {
      source: a.settlement === "pyth" ? { Pyth: {} } : { Reporter: {} },
      oracle: [...a.oracle],
      comparator: a.comparator === "atOrBelow" ? { AtOrBelow: {} } : { AtOrAbove: {} },
      threshold: new BN(a.threshold.toString()),
      threshold_expo: a.thresholdExpo,
      close_ts: new BN(a.closeTs),
      expiry_ts: new BN(a.expiryTs),
      dispute_secs: new BN(a.disputeSecs),
      fee_bps: a.feeBps,
      open_z: new BN(BigInt(Math.round(openZ * 2 ** 48)).toString()),
      deposit: units(a.deposit),
    },
  }, {
    creator, market, position: positionPda(market, creator), usdc_mint: mint, vault: vaultPda(market),
    creator_usdc: getAssociatedTokenAddressSync(mint, creator, true), token_program: TOKEN_PROGRAM_ID, system_program: SystemProgram.programId,
  });
  return { market, ix: ixn };
}

/** Exact on-chain amounts, for when the whole position is used. */
export const exact = (dollars: number) => Math.floor(dollars * UNIT + 1e-6) / UNIT;

// ---------------------------------------------------------------- sending

/** Sends a transaction from the app and reports the outcome. Resolves true on success. */
export type Run = (label: string, build: () => TransactionInstruction[] | Promise<TransactionInstruction[]>) => Promise<boolean>;

export type Sender = (t: Transaction, c: Connection) => Promise<string>;

export async function send(conn: Connection, payer: PublicKey, sendTx: Sender, ixs: TransactionInstruction[]): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const t = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
  const sim = await conn.simulateTransaction(t);
  if (sim.value.err) throw new Error(explain(sim.value.logs ?? [], sim.value.err));
  const sig = await sendTx(t, conn);
  const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error(explain([], res.value.err));
  return sig;
}

/** Turn program logs into a sentence a person can act on. */
export function explain(logs: string[], err: unknown): string {
  const msg = logs.map((l) => /Error Message: (.*)/.exec(l)?.[1]).find(Boolean);
  if (msg) return msg.endsWith(".") ? msg : `${msg}.`;
  if (logs.some((l) => /insufficient funds/i.test(l))) return "Not enough USDC in your wallet.";
  if (JSON.stringify(err).includes("AccountNotFound")) return "Your wallet needs some devnet SOL to pay the network fee.";
  return "The transaction failed. Please try again.";
}

export const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=${CLUSTER}`;
export const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=${CLUSTER}`;

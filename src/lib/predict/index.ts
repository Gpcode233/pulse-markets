/**
 * Pulse × PREDICT pm-AMM.
 *
 * Every Pulse market can have a "mirror" market on the PREDICT pm-AMM program
 * (same question, same expiry, same collateral). Pulse's keeper is the mirror's
 * resolution authority and resolves it from Pulse's own settlement: Pyth for
 * price markets, reporter + dispute window for the rest. PREDICT on its own has
 * creator-only resolution and no oracle; this is what Pulse adds.
 */
import { Buffer } from "buffer";
import { ComputeBudgetProgram, PublicKey, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CU, PmAmmClient, type MarketAccount, type SwapDirection } from "@pm-amm/sdk";
import mirrors from "@/data/predict-markets.json";
import { USDC_MINT, type Market } from "@/lib/chain";
import type { Side } from "@/lib/pmAmm";
import { marketState, minOutput, quoteSwap } from "./helpers";

export const PREDICT_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const PREDICT_FEE = 0.02;
const UNIT = 1e6;

export interface Mirror {
  /** Pulse market address. */
  pulse: string;
  /** PREDICT market PDA. */
  predict: string;
  slug: string;
  name: string;
}

export const MIRRORS: Mirror[] = mirrors as Mirror[];
export const mirrorOf = (pulse: PublicKey | string): Mirror | undefined => {
  const k = typeof pulse === "string" ? pulse : pulse.toBase58();
  return MIRRORS.find((m) => m.pulse === k);
};

export const readOnlyClient = (conn: Connection) => PmAmmClient.readOnly(conn, PREDICT_PROGRAM_ID, USDC_MINT);

/** Short market name for PREDICT (64-byte limit). */
export function mirrorName(m: Market): string {
  const d = new Date(m.pool.expiryTs).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const [kind, subject] = m.slug.split(":");
  const sym = subject?.toUpperCase();
  const name =
    kind === "price" ? `Pulse: ${sym} ${m.comparator === "atOrBelow" ? "<=" : ">="} $${m.threshold.toFixed(2)} on ${d} UTC`
    : kind === "outage" ? `Pulse: ${sym} down ${m.threshold}+ min by ${d} UTC`
    : kind === "gas" ? `Pulse: ${sym} gas >= ${m.threshold} gwei by ${d} UTC`
    : `Pulse: ${m.slug} by ${d} UTC`;
  return Buffer.from(name).subarray(0, 64).toString();
}

export interface PredictQuote {
  /** USDC paid, real units. */
  cost: number;
  /** Shares received (each pays $1 if right). */
  shares: number;
  amountInRaw: number;
  minOutRaw: number;
}

/** Cheapest USDC input that buys at least `shares` of `side`, fee included. Null if the pool can't. */
export function quotePredictBuy(m: MarketAccount, side: Side, shares: number, now = Math.floor(Date.now() / 1000)): PredictQuote | null {
  const s = marketState(m, now);
  if (s.resolved || s.expired || shares <= 0) return null;
  const dir: SwapDirection = side === "yes" ? "usdcToYes" : "usdcToNo";
  const want = Math.round(shares * UNIT);
  let lo = 0;
  let hi = want; // never costs more than the payout
  try {
    if (quoteSwap(m, dir, hi, now).out < want) return null;
  } catch {
    return null;
  }
  for (let i = 0; i < 48 && hi - lo > 1; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (quoteSwap(m, dir, mid, now).out >= want) hi = mid;
    else lo = mid;
  }
  const q = quoteSwap(m, dir, hi, now);
  return { cost: hi / UNIT, shares: q.out / UNIT, amountInRaw: hi, minOutRaw: minOutput(q, 100) };
}

export const predictYesPrice = (m: MarketAccount) => marketState(m).price;

/** Buy `side` on the PREDICT mirror: CU budget, both outcome ATAs (the program needs both), swap. */
export async function predictBuyIxs(conn: Connection, owner: PublicKey, market: PublicKey, m: MarketAccount, side: Side, q: PredictQuote): Promise<TransactionInstruction[]> {
  const c = readOnlyClient(conn);
  const yes = c.yesMint(market);
  const no = c.noMint(market);
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(USDC_MINT, owner), owner, USDC_MINT),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(yes, owner), owner, yes),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(no, owner), owner, no),
    await c.ix.swap({ signer: owner, market, direction: side === "yes" ? "usdcToYes" : "usdcToNo", amountIn: q.amountInRaw, minOutput: q.minOutRaw, creatorAuthority: m.authority }),
  ];
}

export interface PredictHolding {
  mirror: Mirror;
  market: MarketAccount;
  yes: number;
  no: number;
}

/** Owner's YES/NO balances on every mirror market, in one RPC round per batch. */
export async function fetchPredictHoldings(conn: Connection, owner: PublicKey | null): Promise<{ markets: Record<string, MarketAccount>; holdings: PredictHolding[] }> {
  if (!MIRRORS.length) return { markets: {}, holdings: [] };
  const c = readOnlyClient(conn);
  const pdas = MIRRORS.map((x) => new PublicKey(x.predict));
  const ns = c.program.account as unknown as { market: { fetchMultiple(a: PublicKey[]): Promise<(MarketAccount | null)[]> } };
  const accts = await ns.market.fetchMultiple(pdas);
  const markets: Record<string, MarketAccount> = {};
  accts.forEach((a, i) => { if (a) markets[MIRRORS[i].pulse] = a; });
  if (!owner) return { markets, holdings: [] };
  const atas = pdas.flatMap((p) => [getAssociatedTokenAddressSync(c.yesMint(p), owner), getAssociatedTokenAddressSync(c.noMint(p), owner)]);
  const infos = await conn.getMultipleAccountsInfo(atas);
  const amt = (i: number) => (infos[i] ? Number(infos[i]!.data.readBigUInt64LE(64)) / UNIT : 0);
  const holdings = MIRRORS.map((mirror, i) => ({ mirror, market: markets[mirror.pulse], yes: amt(2 * i), no: amt(2 * i + 1) }))
    .filter((h) => h.market && (h.yes > 0 || h.no > 0));
  return { markets, holdings };
}

/** Claim winnings on a resolved mirror. */
export async function predictClaimIxs(conn: Connection, owner: PublicKey, market: PublicKey): Promise<TransactionInstruction[]> {
  const c = readOnlyClient(conn);
  return [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), await c.ix.claimWinnings({ signer: owner, market })];
}

/** Sell all of `side` back to the PREDICT pool for USDC (1% slippage). Null if it can't quote. */
export async function predictSellIxs(conn: Connection, owner: PublicKey, market: PublicKey, m: MarketAccount, side: Side, shares: number): Promise<TransactionInstruction[] | null> {
  const dir: SwapDirection = side === "yes" ? "yesToUsdc" : "noToUsdc";
  const raw = Math.floor(shares * UNIT);
  let q;
  try { q = quoteSwap(m, dir, raw); } catch { return null; }
  const c = readOnlyClient(conn);
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(USDC_MINT, owner), owner, USDC_MINT),
    await c.ix.swap({ signer: owner, market, direction: dir, amountIn: raw, minOutput: minOutput(q, 100), creatorAuthority: m.authority }),
  ];
}

/** USDC a full sale of `shares` would return right now, or null. */
export function quotePredictSell(m: MarketAccount, side: Side, shares: number): number | null {
  try {
    const s = marketState(m);
    if (s.resolved || s.expired) return null;
    return quoteSwap(m, side === "yes" ? "yesToUsdc" : "noToUsdc", Math.floor(shares * UNIT)).out / UNIT;
  } catch {
    return null;
  }
}

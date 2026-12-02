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
import { CU, PmAmmClient, decodeName, type MarketAccount, type SwapDirection } from "@pm-amm/sdk";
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

/** Mirrors recorded by scripts/predict-markets.ts. The app also finds new ones on-chain (discoverMirrors). */
export const MIRRORS: Mirror[] = mirrors as Mirror[];

export const readOnlyClient = (conn: Connection) => PmAmmClient.readOnly(conn, PREDICT_PROGRAM_ID, USDC_MINT);

/** Current PREDICT Market account size (filters out older layouts). */
const MARKET_SIZE = 443;

/**
 * Finds the PREDICT mirror of each Pulse market on-chain: a market whose authority is the
 * Pulse market's creator, with the same name Pulse gives it and an end time within 15 minutes
 * of the Pulse expiry. Recorded mirrors in MIRRORS win.
 */
export async function discoverMirrors(conn: Connection, pulse: Market[]): Promise<{ mirrors: Mirror[]; accounts: Record<string, MarketAccount> }> {
  const c = readOnlyClient(conn);
  const ns = c.program.account as unknown as {
    market: { all(f: unknown[]): Promise<{ publicKey: PublicKey; account: MarketAccount }[]> };
  };
  const creators = [...new Set(pulse.map((m) => m.creator.toBase58()))];
  const found = (await Promise.all(
    creators.map((a) => ns.market.all([{ dataSize: MARKET_SIZE }, { memcmp: { offset: 8, bytes: a } }]).catch(() => [])),
  )).flat();
  const accounts: Record<string, MarketAccount> = {};
  const mirrors: Mirror[] = [];
  for (const m of pulse) {
    const key = m.address.toBase58();
    const recorded = MIRRORS.find((x) => x.pulse === key);
    const hit = recorded
      ? found.find((f) => f.publicKey.toBase58() === recorded.predict)
      : found.find((f) => {
          if (!f.account.authority.equals(m.creator)) return false;
          if (Math.abs(f.account.endTs.toNumber() - m.pool.expiryTs / 1000) > 900) return false;
          return decodeName(f.account.name as unknown as number[]) === mirrorName(m);
        });
    if (!hit) continue;
    accounts[key] = hit.account;
    mirrors.push(recorded ?? { pulse: key, predict: hit.publicKey.toBase58(), slug: m.slug, name: mirrorName(m) });
  }
  return { mirrors, accounts };
}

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

/** Owner's YES/NO balances on every mirror market. */
export async function fetchPredictHoldings(
  conn: Connection, owner: PublicKey | null, mirrors: Mirror[], accounts: Record<string, MarketAccount>,
): Promise<PredictHolding[]> {
  if (!owner || !mirrors.length) return [];
  const c = readOnlyClient(conn);
  const pdas = mirrors.map((x) => new PublicKey(x.predict));
  const atas = pdas.flatMap((p) => [getAssociatedTokenAddressSync(c.yesMint(p), owner), getAssociatedTokenAddressSync(c.noMint(p), owner)]);
  const infos = await conn.getMultipleAccountsInfo(atas);
  const amt = (i: number) => (infos[i] ? Number(infos[i]!.data.readBigUInt64LE(64)) / UNIT : 0);
  return mirrors
    .map((mirror, i) => ({ mirror, market: accounts[mirror.pulse], yes: amt(2 * i), no: amt(2 * i + 1) }))
    .filter((h) => h.market && (h.yes > 0 || h.no > 0));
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

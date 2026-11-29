/**
 * Two-sided pm-AMM, in dollars. Mirrors programs/pulse_markets/src/{math,state,lib}.rs.
 * Used for quotes and previews; the program is the authority on-chain.
 */

export type Side = "yes" | "no";
export type Status = "active" | "proposed" | "yes" | "no" | "void";

export const Z_MAX = 3.5;

export interface Pool {
  startTs: number; // ms
  closeTs: number;
  expiryTs: number;
  feeBps: number;
  openPrice: number;
  lBase: number;
  lNow: number;
  yes: number;
  no: number;
  yesIdle: number;
  noIdle: number;
  lpShares: number;
  collateral: number;
  status: Status;
}

const phi = (a: number) => Math.exp((-a * a) / 2) / Math.sqrt(2 * Math.PI);

export function normCdf(z: number): number {
  const a = Math.abs(z);
  if (a > 8) return z < 0 ? 0 : 1;
  let sum = a;
  let term = a;
  for (let k = 3; k < 300 && term > 1e-18; k += 2) {
    term *= (a * a) / k;
    sum += term;
  }
  const half = phi(a) * sum;
  return z < 0 ? 0.5 - half : 0.5 + half;
}

/** Inverse of normCdf, by bisection. */
export function normInv(p: number): number {
  let lo = -6;
  let hi = 6;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** g(z) = z*Phi(z) + phi(z); reserves are L*g(z) of NO and L*g(-z) of YES. */
export function g(z: number): number {
  const a = Math.abs(z);
  const h = Math.max(0, phi(a) - a * normCdf(-a));
  return z < 0 ? h : a + h;
}

export function openPool(price: number, deposit: number, startTs: number, closeTs: number, expiryTs: number, feeBps = 100): Pool {
  const z = normInv(price);
  const lBase = deposit / g(Math.abs(z));
  return {
    startTs, closeTs, expiryTs, feeBps,
    openPrice: price,
    lBase, lNow: lBase,
    yes: lBase * g(-z),
    no: lBase * g(z),
    yesIdle: 0, noIdle: 0,
    lpShares: deposit,
    collateral: deposit,
    status: "active",
  };
}

/** Shrink trading reserves to match time left. The price does not move. */
export function accrue(p: Pool, now: number): Pool {
  const at = Math.min(Math.max(now, p.startTs), p.closeTs);
  const l = p.lBase * Math.sqrt((p.expiryTs - at) / (p.expiryTs - p.startTs));
  if (l >= p.lNow) return p;
  const k = l / p.lNow;
  return {
    ...p,
    lNow: l,
    yes: p.yes * k,
    no: p.no * k,
    yesIdle: p.yesIdle + p.yes * (1 - k),
    noIdle: p.noIdle + p.no * (1 - k),
  };
}

const skew = (p: Pool, side: Side) => (side === "yes" ? p.no - p.yes : p.yes - p.no);

export function price(p: Pool, side: Side): number {
  return normCdf(skew(p, side) / p.lNow);
}

export const canTrade = (p: Pool, now: number) => p.status === "active" && now < p.closeTs;

/** Total to pay for `shares`, fee included. Null when the pool is too small. */
export function quoteBuy(pool: Pool, side: Side, shares: number, now: number): { cost: number; fee: number; total: number } | null {
  if (!canTrade(pool, now) || !(shares > 0)) return null;
  const p = accrue(pool, now);
  const s = skew(p, side);
  const z1 = (s + shares) / p.lNow;
  if (Math.abs(z1) > Z_MAX || Math.abs(s / p.lNow) > Z_MAX) return null;
  const cost = Math.min(shares, p.lNow * (g(z1) - g(s / p.lNow)));
  const fee = (cost * p.feeBps) / 10_000;
  return { cost, fee, total: cost + fee };
}

/** Cash returned for `shares`, after the fee. Null when the pool is too small. */
export function quoteSell(pool: Pool, side: Side, shares: number, now: number): { gross: number; fee: number; net: number } | null {
  if (!canTrade(pool, now) || !(shares > 0)) return null;
  const p = accrue(pool, now);
  const s = skew(p, side);
  const z1 = (s - shares) / p.lNow;
  if (Math.abs(z1) > Z_MAX || Math.abs(s / p.lNow) > Z_MAX) return null;
  const gross = Math.min(shares, p.lNow * (g(s / p.lNow) - g(z1)));
  const fee = (gross * p.feeBps) / 10_000;
  return { gross, fee, net: gross - fee };
}

/** Add to one side's reserve and the opposite side's reserve. */
function move(p: Pool, side: Side, own: number, other: number): Pool {
  return side === "yes"
    ? { ...p, yes: p.yes + own, no: p.no + other }
    : { ...p, no: p.no + own, yes: p.yes + other };
}

export function buy(pool: Pool, side: Side, shares: number, now: number): { pool: Pool; total: number } | null {
  const q = quoteBuy(pool, side, shares, now);
  if (!q) return null;
  const p = move(accrue(pool, now), side, q.cost - shares, q.cost);
  return {
    total: q.total,
    pool: { ...p, yesIdle: p.yesIdle + q.fee, noIdle: p.noIdle + q.fee, collateral: p.collateral + q.total },
  };
}

export function sell(pool: Pool, side: Side, shares: number, now: number): { pool: Pool; net: number } | null {
  const q = quoteSell(pool, side, shares, now);
  if (!q) return null;
  const p = move(accrue(pool, now), side, shares - q.gross, -q.gross);
  return {
    net: q.net,
    pool: { ...p, yesIdle: p.yesIdle + q.fee, noIdle: p.noIdle + q.fee, collateral: p.collateral - q.net },
  };
}

/** Surplus comes back as `yes` or `no` shares. */
export function addLiquidity(pool: Pool, amount: number, now: number): { pool: Pool; lp: number; yes: number; no: number } | null {
  if (!canTrade(pool, now) || !(amount > 0)) return null;
  const p = accrue(pool, now);
  const yes = p.yes + p.yesIdle;
  const no = p.no + p.noIdle;
  const lp = (amount * p.lpShares) / Math.max(yes, no);
  const k = lp / p.lpShares;
  return {
    lp,
    yes: amount - yes * k,
    no: amount - no * k,
    pool: {
      ...p,
      yes: p.yes * (1 + k), no: p.no * (1 + k),
      yesIdle: p.yesIdle * (1 + k), noIdle: p.noIdle * (1 + k),
      lBase: p.lBase * (1 + k), lNow: p.lNow * (1 + k),
      lpShares: p.lpShares + lp,
      collateral: p.collateral + amount,
    },
  };
}

export function removeLiquidity(pool: Pool, lp: number, now: number): { pool: Pool; yes: number; no: number } | null {
  if (!(lp > 0) || lp > pool.lpShares) return null;
  const p = accrue(pool, now);
  const k = lp / p.lpShares;
  const r = 1 - k;
  return {
    yes: (p.yes + p.yesIdle) * k,
    no: (p.no + p.noIdle) * k,
    pool: {
      ...p,
      yes: p.yes * r, no: p.no * r, yesIdle: p.yesIdle * r, noIdle: p.noIdle * r,
      lBase: p.lBase * r, lNow: p.lNow * r, lpShares: p.lpShares - lp,
    },
  };
}

export function payout(p: Pool, yes: number, no: number): number {
  if (p.status === "yes") return yes;
  if (p.status === "no") return no;
  if (p.status === "void") return yes * p.openPrice + no * (1 - p.openPrice);
  return 0;
}

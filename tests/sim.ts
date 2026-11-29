import * as amm from "../src/lib/pmAmm";
import type { Pool, Side, Status } from "../src/lib/pmAmm";

/** One person's holdings in one market. `cost` is net cash paid per side. */
export interface Position {
  yes: number;
  no: number;
  lp: number;
  cost: Record<Side, number>;
  lpPaid: number;
  redeemed: number | null;
}

export interface DemoState {
  pools: Record<string, Pool>;
  positions: Record<string, Position>;
}

export type Action =
  | { type: "buy"; id: string; side: Side; shares: number; now: number }
  | { type: "sell"; id: string; side: Side; shares: number; now: number }
  | { type: "addLiquidity"; id: string; amount: number; now: number }
  | { type: "removeLiquidity"; id: string; now: number }
  | { type: "settle"; id: string; outcome: Exclude<Status, "active"> }
  | { type: "redeem"; id: string };

export const EMPTY: Position = { yes: 0, no: 0, lp: 0, cost: { yes: 0, no: 0 }, lpPaid: 0, redeemed: null };

/** Invalid actions return the same state. */
export function reduce(s: DemoState, a: Action): DemoState {
  const pool = s.pools[a.id];
  const pos = s.positions[a.id] ?? EMPTY;
  const next = (p: Pool, x: Partial<Position>): DemoState => ({
    pools: { ...s.pools, [a.id]: p },
    positions: { ...s.positions, [a.id]: { ...pos, ...x } },
  });

  switch (a.type) {
    case "buy": {
      const r = amm.buy(pool, a.side, a.shares, a.now);
      if (!r) return s;
      return next(r.pool, { [a.side]: pos[a.side] + a.shares, cost: { ...pos.cost, [a.side]: pos.cost[a.side] + r.total } });
    }
    case "sell": {
      if (a.shares > pos[a.side]) return s;
      const r = amm.sell(pool, a.side, a.shares, a.now);
      if (!r) return s;
      const left = pos[a.side] - a.shares;
      const cost = pos[a.side] > 0 ? (pos.cost[a.side] * left) / pos[a.side] : 0;
      return next(r.pool, { [a.side]: left, cost: { ...pos.cost, [a.side]: cost } });
    }
    case "addLiquidity": {
      const r = amm.addLiquidity(pool, a.amount, a.now);
      if (!r) return s;
      return next(r.pool, { lp: pos.lp + r.lp, yes: pos.yes + r.yes, no: pos.no + r.no, lpPaid: pos.lpPaid + a.amount });
    }
    case "removeLiquidity": {
      const r = amm.removeLiquidity(pool, pos.lp, a.now);
      if (!r) return s;
      return next(r.pool, { lp: 0, lpPaid: 0, yes: pos.yes + r.yes, no: pos.no + r.no });
    }
    case "settle":
      return pool.status === "active" ? { ...s, pools: { ...s.pools, [a.id]: { ...pool, status: a.outcome } } } : s;
    case "redeem": {
      const amount = amm.payout(pool, pos.yes, pos.no);
      if (amount <= 0) return s;
      return next(
        { ...pool, collateral: pool.collateral - amount },
        { yes: 0, no: 0, redeemed: (pos.redeemed ?? 0) + amount, cost: { yes: 0, no: 0 } },
      );
    }
  }
}

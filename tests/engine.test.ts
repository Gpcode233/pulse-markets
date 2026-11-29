import assert from "node:assert/strict";
import { test } from "node:test";
import * as amm from "../src/lib/pmAmm";
import { reduce, type Action, type DemoState } from "./sim";

const H = 3_600_000;
const fresh = (p = 0.22, deposit = 60_000) => amm.openPool(p, deposit, 0, 71.75 * H, 72 * H);
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test("opens at the requested price and both sides sum to $1", () => {
  for (const p of [0.02, 0.08, 0.22, 0.5, 0.9]) {
    const pool = fresh(p);
    near(amm.price(pool, "yes"), p);
    near(amm.price(pool, "yes") + amm.price(pool, "no"), 1);
  }
});

test("each side pushes the other's price the opposite way", () => {
  const pool = fresh();
  const y = amm.buy(pool, "yes", 2000, 0)!.pool;
  assert.ok(amm.price(y, "yes") > 0.22 && amm.price(y, "no") < 0.78);
  const n = amm.buy(pool, "no", 2000, 0)!.pool;
  assert.ok(amm.price(n, "no") > 0.78 && amm.price(n, "yes") < 0.22);
});

test("liquidity decay leaves the price alone", () => {
  const pool = fresh();
  for (const h of [1, 30, 60, 71]) near(amm.price(amm.accrue(pool, h * H), "yes"), 0.22);
  assert.ok(amm.quoteBuy(pool, "yes", 1000, 71 * H)!.total > amm.quoteBuy(pool, "yes", 1000, 0)!.total);
});

test("closed markets and oversized trades are refused", () => {
  const pool = fresh();
  assert.equal(amm.quoteBuy(pool, "yes", 100, 72 * H), null);
  assert.equal(amm.quoteBuy(pool, "yes", 1e7, 0), null);
  assert.equal(amm.quoteBuy(pool, "yes", 0, 0), null);
  assert.equal(amm.quoteBuy({ ...pool, status: "yes" }, "yes", 100, 0), null);
});

test("selling what you bought never profits", () => {
  for (const side of ["yes", "no"] as const) {
    const b = amm.buy(fresh(), side, 500, 0)!;
    assert.ok(amm.sell(b.pool, side, 500, 0)!.net < b.total);
  }
});

test("random trading stays fully backed under every outcome", () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let run = 0; run < 100; run++) {
    const id = "m";
    const start = fresh(0.05 + rnd() * 0.9);
    let s: DemoState = { pools: { [id]: start }, positions: {} };
    // Shares the creator received at opening.
    const outside = { yes: 60_000 - start.yes, no: 60_000 - start.no };
    let now = 0;
    for (let i = 0; i < 60; i++) {
      now += rnd() * H;
      const side = rnd() < 0.5 ? "yes" : "no";
      const held = s.positions[id]?.[side] ?? 0;
      const acts: Action[] = [
        { type: "buy", id, side, shares: 1 + rnd() * 3000, now },
        { type: "sell", id, side, shares: held * rnd(), now },
        { type: "addLiquidity", id, amount: 1 + rnd() * 5000, now },
        { type: "removeLiquidity", id, now },
      ];
      s = reduce(s, acts[Math.floor(rnd() * 4)]);
      const p = s.pools[id];
      const pos = s.positions[id];
      near(outside.yes + (pos?.yes ?? 0) + p.yes + p.yesIdle, p.collateral, 1e-4);
      near(outside.no + (pos?.no ?? 0) + p.no + p.noIdle, p.collateral, 1e-4);
      assert.ok(p.yes >= -1e-6 && p.no >= -1e-6);
    }
    for (const outcome of ["yes", "no", "void"] as const) {
      let t = reduce(s, { type: "settle", id, outcome });
      t = reduce(t, { type: "removeLiquidity", id, now });
      t = reduce(t, { type: "redeem", id });
      assert.ok(t.pools[id].collateral >= -1e-4);
    }
  }
});

test("only the winning side is paid, and only once", () => {
  let s: DemoState = { pools: { m: fresh() }, positions: {} };
  s = reduce(s, { type: "buy", id: "m", side: "yes", shares: 500, now: 0 });
  s = reduce(s, { type: "buy", id: "m", side: "no", shares: 300, now: 0 });
  assert.equal(reduce(s, { type: "redeem", id: "m" }), s);
  const no = reduce(reduce(s, { type: "settle", id: "m", outcome: "no" }), { type: "redeem", id: "m" });
  assert.equal(no.positions.m.redeemed, 300);
  assert.equal(reduce(no, { type: "redeem", id: "m" }), no);
  assert.equal(reduce(no, { type: "settle", id: "m", outcome: "yes" }), no);
});

/** Runs the compiled program in LiteSVM. Build first with `anchor build`. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import anchor from "@anchor-lang/core";
import {
  ACCOUNT_SIZE, AccountLayout, MINT_SIZE, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import * as amm from "../src/lib/pmAmm";

const { BN, BorshCoder, EventParser } = anchor as any;
const root = new URL("..", import.meta.url);
const idl = JSON.parse(fs.readFileSync(new URL("target/idl/pulse_markets.json", root), "utf8"));
const so = fs.readFileSync(new URL("target/deploy/pulse_markets.so", root));
const PID = new PublicKey(idl.address);
const coder = new BorshCoder(idl);
const RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const FEED = Buffer.from("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", "hex");

const T0 = 1_800_000_000;
const HOUR = 3600;
const TERM = 72 * HOUR;
const usd = (n: number) => Math.round(n * 1e6);
const bn = (n: number | bigint | string) => new BN(n.toString());
// Read BN words directly: bn.js can return a corrupt string from toString() on decoded values.
const num = (x: any) => {
  let v = 0;
  for (let i = x.length - 1; i >= 0; i--) v = v * 67_108_864 + (x.words[i] ?? 0);
  return x.negative ? -v : v;
};
const pda = (...s: (string | Buffer)[]) => PublicKey.findProgramAddressSync(s.map((x) => Buffer.from(x as any)), PID)[0];

type Side = "yes" | "no";
const sideArg = (s: Side) => (s === "yes" ? { Yes: {} } : { No: {} });

class Env {
  svm = new LiteSVM();
  mint = Keypair.generate().publicKey;
  creator = Keypair.generate();
  reporter = Keypair.generate();
  alice = Keypair.generate();
  bob = Keypair.generate();
  mallory = Keypair.generate();
  id = Buffer.alloc(16, 7);
  maxCu = 0;

  constructor() {
    this.svm.addProgram(PID, so);
    const data = Buffer.alloc(MINT_SIZE);
    MintLayout.encode({
      mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 0n, decimals: 6,
      isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default,
    }, data);
    this.svm.setAccount(this.mint, { lamports: 1e9, data, owner: TOKEN_PROGRAM_ID, executable: false });
    for (const k of [this.creator, this.reporter, this.alice, this.bob, this.mallory]) {
      this.svm.airdrop(k.publicKey, 10_000_000_000n);
      this.fund(k.publicKey, usd(1_000_000));
    }
    this.warp(T0);
  }

  get market() { return pda("market", this.creator.publicKey.toBuffer(), this.id); }
  get vault() { return pda("vault", this.market.toBuffer()); }
  ata(o: PublicKey) { return getAssociatedTokenAddressSync(this.mint, o, true); }
  position(o: PublicKey) { return pda("position", this.market.toBuffer(), o.toBuffer()); }

  fund(owner: PublicKey, amount: number, mint = this.mint, at = this.ata(owner)) {
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode({
      mint, owner, amount: BigInt(amount), delegateOption: 0, delegate: PublicKey.default, state: 1,
      isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default,
    }, data);
    this.svm.setAccount(at, { lamports: 1e9, data, owner: TOKEN_PROGRAM_ID, executable: false });
  }

  warp(ts: number) {
    const c = this.svm.getClock();
    c.unixTimestamp = BigInt(ts);
    this.svm.setClock(c);
  }

  ix(name: string, args: any, accounts: Record<string, PublicKey>): TransactionInstruction {
    const def = idl.instructions.find((i: any) => i.name === name);
    return {
      programId: PID,
      keys: def.accounts.map((a: any) => {
        assert.ok(accounts[a.name], `${name}.${a.name}`);
        return { pubkey: accounts[a.name], isSigner: !!a.signer, isWritable: !!a.writable };
      }),
      data: coder.instruction.encode(name, args),
    } as TransactionInstruction;
  }

  send(ix: TransactionInstruction, signer: Keypair) {
    const tx = new Transaction().add(ix);
    this.svm.expireBlockhash();
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signer.publicKey;
    tx.sign(signer);
    const r: any = this.svm.sendTransaction(tx);
    if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") || String(r.err()));
    this.maxCu = Math.max(this.maxCu, Number(r.computeUnitsConsumed()));
    return r;
  }

  create(o: any = {}) {
    const z = amm.normInv(o.price ?? 0.22);
    const args = {
      source: o.source ?? { Pyth: {} },
      oracle: [...(o.oracle ?? FEED)],
      comparator: o.comparator ?? { AtOrBelow: {} },
      threshold: bn(o.threshold ?? 14280),
      threshold_expo: o.expo ?? -2,
      close_ts: bn(o.close ?? T0 + TERM - 15 * 60),
      expiry_ts: bn(o.expiry ?? T0 + TERM),
      dispute_secs: bn(o.dispute ?? 0),
      fee_bps: o.fee ?? 100,
      open_z: bn(o.z ?? BigInt(Math.round(z * 2 ** 48))),
      deposit: bn(o.deposit ?? usd(60_000)),
    };
    return this.send(this.ix("create_market", { market_id: [...this.id], args }, {
      creator: this.creator.publicKey, market: this.market, position: this.position(this.creator.publicKey),
      usdc_mint: this.mint, vault: this.vault, creator_usdc: this.ata(this.creator.publicKey),
      token_program: TOKEN_PROGRAM_ID, system_program: SystemProgram.programId,
    }), this.creator);
  }

  trade(name: string, who: Keypair, args: any, over: Record<string, PublicKey> = {}) {
    return this.send(this.ix(name, args, {
      owner: who.publicKey, market: this.market, position: this.position(who.publicKey), usdc_mint: this.mint,
      vault: this.vault, owner_usdc: this.ata(who.publicKey), token_program: TOKEN_PROGRAM_ID,
      system_program: SystemProgram.programId, ...over,
    }), who);
  }

  buy(who: Keypair, side: Side, n: number, max = Number.MAX_SAFE_INTEGER) {
    return this.trade("buy", who, { side: sideArg(side), shares: bn(n), max_cost: bn(max) });
  }
  sell(who: Keypair, side: Side, n: number, min = 0) {
    return this.trade("sell", who, { side: sideArg(side), shares: bn(n), min_proceeds: bn(min) });
  }
  add(who: Keypair, n: number) { return this.trade("add_liquidity", who, { amount: bn(n), min_lp: bn(0) }); }
  remove(who: Keypair, n: number) { return this.trade("remove_liquidity", who, { lp: bn(n), min_yes: bn(0), min_no: bn(0) }); }
  redeem(who: Keypair) { return this.trade("redeem", who, {}); }

  resolve(name: string, who: Keypair, args: any = {}) {
    return this.send(this.ix(name, args, { signer: who.publicKey, market: this.market }), who);
  }

  pyth(o: any = {}) {
    const b = Buffer.alloc(134);
    Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]).copy(b, 0);
    b[40] = o.level ?? 1;
    (o.feed ?? FEED).copy(b, 41);
    b.writeBigInt64LE(BigInt(o.price ?? 14_000_000_000), 73);
    b.writeBigUInt64LE(BigInt(o.conf ?? 5_000_000), 81);
    b.writeInt32LE(o.expo ?? -8, 89);
    b.writeBigInt64LE(BigInt(o.at ?? T0 + TERM), 93);
    b.writeBigInt64LE(BigInt(o.prev ?? T0 + TERM - 1), 101);
    const key = Keypair.generate().publicKey;
    this.svm.setAccount(key, { lamports: 1e9, data: b, owner: o.owner ?? RECEIVER, executable: false });
    return key;
  }
  settle(o: any = {}) {
    return this.send(this.ix("settle_with_pyth", {}, { market: this.market, price_update: this.pyth(o) }), this.mallory);
  }

  m() { return coder.accounts.decode("Market", Buffer.from(this.svm.getAccount(this.market)!.data)); }
  p(who: Keypair) {
    const a = this.svm.getAccount(this.position(who.publicKey));
    if (!a || !a.data.length) return { yes: 0, no: 0, lp: 0 };
    const d = coder.accounts.decode("Position", Buffer.from(a.data));
    return { yes: num(d.yes), no: num(d.no), lp: num(d.lp) };
  }
  tokens(at: PublicKey) { return Number(AccountLayout.decode(Buffer.from(this.svm.getAccount(at)!.data)).amount); }
  cash(who: Keypair) { return this.tokens(this.ata(who.publicKey)); }
  status() { return Object.keys(this.m().status)[0]; }

  /** Before settlement, vault = collateral = all YES = all NO. */
  solvent(people: Keypair[]) {
    const m = this.m();
    const held = people.map((k) => this.p(k));
    const c = num(m.collateral);
    assert.equal(this.tokens(this.vault), c, "vault");
    assert.equal(held.reduce((s, h) => s + h.yes, 0) + num(m.yes_reserve) + num(m.yes_idle), c, "yes");
    assert.equal(held.reduce((s, h) => s + h.no, 0) + num(m.no_reserve) + num(m.no_idle), c, "no");
    assert.equal(held.reduce((s, h) => s + h.lp, 0), num(m.lp_shares), "lp");
  }
}

const fails = (f: () => unknown, why: string) => assert.throws(f, (e: any) => {
  assert.ok(e.message.includes(why), `expected ${why}, got:\n${e.message}`);
  return true;
});

test("opens fully backed at the requested price", () => {
  const e = new Env();
  e.create();
  assert.ok(Math.abs(e.m().open_price_ppm - 220_000) <= 2);
  e.solvent([e.creator]);
});

test("rejects bad market settings", () => {
  const bad: [any, string][] = [
    [{ expiry: T0 - 1 }, "BadSchedule"],
    [{ close: T0 + TERM }, "BadSchedule"],
    [{ close: T0 }, "BadSchedule"],
    [{ expiry: T0 + 400 * 86400 }, "BadSchedule"],
    [{ fee: 501 }, "FeeTooHigh"],
    [{ deposit: usd(9) }, "DepositTooSmall"],
    [{ price: 0.001 }, "BadOpeningPrice"],
    [{ z: -(2n ** 63n) }, "BadOpeningPrice"],
    [{ expo: 1 }, "BadExponent"],
    [{ source: { Reporter: {} }, dispute: 10 }, "BadSchedule"],
  ];
  for (const [o, why] of bad) fails(() => new Env().create(o), why);
  const e = new Env();
  fails(() => e.create({ source: { Reporter: {} }, dispute: 3600, oracle: e.creator.publicKey.toBuffer() }), "ReporterIsCreator");
});

test("YES and NO buyers trade against each other; both prices match the UI quotes", () => {
  for (const price of [0.08, 0.22, 0.5, 0.9]) {
    const e = new Env();
    e.create({ price });
    let pool = amm.openPool(price, 60_000, T0 * 1000, (T0 + TERM - 900) * 1000, (T0 + TERM) * 1000);
    let t = T0;
    for (const [who, side, n] of [[e.alice, "yes", 500], [e.bob, "no", 2000], [e.alice, "yes", 37.5], [e.bob, "no", 100]] as [Keypair, Side, number][]) {
      e.warp((t += 7 * HOUR));
      const before = e.cash(who);
      e.buy(who, side, usd(n));
      const r = amm.buy(pool, side, n, t * 1000)!;
      pool = r.pool;
      assert.ok(Math.abs((before - e.cash(who)) / 1e6 - r.total) < 0.001, `${price} ${side}`);
      e.solvent([e.creator, e.alice, e.bob]);
    }
    const before = e.cash(e.alice);
    e.sell(e.alice, "yes", usd(100));
    assert.ok(Math.abs((e.cash(e.alice) - before) / 1e6 - amm.sell(pool, "yes", 100, t * 1000)!.net) < 0.001);
  }
});

test("slippage limits, zero amounts and overselling are refused", () => {
  const e = new Env();
  e.create();
  fails(() => e.buy(e.alice, "yes", usd(100), usd(1)), "Slippage");
  fails(() => e.buy(e.alice, "yes", 0), "ZeroAmount");
  fails(() => e.buy(e.alice, "yes", usd(900_000)), "PriceOutOfRange");
  e.buy(e.alice, "yes", usd(100));
  fails(() => e.sell(e.alice, "yes", usd(100), usd(99)), "Slippage");
  fails(() => e.sell(e.alice, "yes", usd(101)), "NotEnoughShares");
  fails(() => e.sell(e.alice, "no", 1), "NotEnoughShares");
  fails(() => e.sell(e.bob, "yes", usd(1)), "NotEnoughShares");
});

test("cannot trade with someone else's position, vault or mint", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(100));
  const args = { side: sideArg("yes"), shares: bn(usd(100)), min_proceeds: bn(0) };
  fails(() => e.trade("sell", e.mallory, args, { position: e.position(e.alice.publicKey) }), "ConstraintSeeds");
  fails(() => e.trade("buy", e.mallory, { side: sideArg("yes"), shares: bn(usd(1)), max_cost: bn(usd(1)) }, { vault: e.ata(e.bob.publicKey) }), "ConstraintSeeds");
  fails(() => e.trade("buy", e.mallory, { side: sideArg("yes"), shares: bn(usd(1)), max_cost: bn(usd(1)) }, { owner_usdc: e.ata(e.alice.publicKey) }), "ConstraintTokenOwner");
  const fake = Keypair.generate().publicKey;
  e.svm.setAccount(fake, { ...e.svm.getAccount(e.mint)! });
  const fakeAta = Keypair.generate().publicKey;
  e.fund(e.mallory.publicKey, usd(100), fake, fakeAta);
  fails(() => e.trade("buy", e.mallory, { side: sideArg("yes"), shares: bn(usd(1)), max_cost: bn(usd(1)) }, { usdc_mint: fake, owner_usdc: fakeAta }), "ConstraintHasOne");
});

test("split and merge are exactly one dollar per pair", () => {
  const e = new Env();
  e.create();
  const start = e.cash(e.alice);
  e.trade("split", e.alice, { amount: bn(usd(100)) });
  e.solvent([e.creator, e.alice]);
  fails(() => e.trade("merge", e.alice, { amount: bn(usd(101)) }), "NotEnoughShares");
  e.trade("merge", e.alice, { amount: bn(usd(100)) });
  assert.equal(e.cash(e.alice), start);
});

test("trading closes before the reading", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(100));
  e.warp(T0 + TERM - 900);
  fails(() => e.buy(e.alice, "yes", usd(1)), "TradingClosed");
  fails(() => e.sell(e.alice, "yes", usd(1)), "TradingClosed");
  fails(() => e.add(e.alice, usd(1)), "TradingClosed");
  fails(() => e.settle(), "NotYetExpired");
  fails(() => e.redeem(e.alice), "NotSettled");
});

test("price drop: YES wins, everyone is paid and the vault empties", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(500));
  e.buy(e.bob, "no", usd(800));
  e.warp(T0 + TERM + 5);
  e.settle({ price: 14_280_000_000 }); // exactly at the threshold
  assert.equal(e.status(), "YesWon");
  const a = e.cash(e.alice);
  e.redeem(e.alice);
  assert.equal(e.cash(e.alice) - a, usd(500));
  fails(() => e.redeem(e.alice), "NothingToRedeem");
  fails(() => e.redeem(e.bob), "NothingToRedeem");
  fails(() => e.trade("merge", e.alice, { amount: bn(1) }), "NotActive");
  e.remove(e.creator, e.p(e.creator).lp);
  e.redeem(e.creator);
  assert.equal(e.tokens(e.vault), 0);
});

test("no price drop: NO wins", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(500));
  e.buy(e.bob, "no", usd(800));
  e.warp(T0 + TERM + 5);
  e.settle({ price: 14_280_000_001 });
  assert.equal(e.status(), "NoWon");
  const b = e.cash(e.bob);
  e.redeem(e.bob);
  assert.equal(e.cash(e.bob) - b, usd(800));
  fails(() => e.redeem(e.alice), "NothingToRedeem");
  fails(() => e.settle(), "NotActive");
});

test("forged, stale, early, wrong or uncertain prices are refused", () => {
  const e = new Env();
  e.create();
  e.warp(T0 + TERM + 2 * HOUR);
  fails(() => e.settle({ owner: SystemProgram.programId }), "BadPriceAccount");
  fails(() => e.settle({ level: 0 }), "BadPriceAccount");
  fails(() => e.settle({ feed: Buffer.alloc(32, 1) }), "WrongFeed");
  fails(() => e.settle({ at: T0 + TERM - 1, prev: T0 + TERM - 2 }), "WrongPriceTime");
  fails(() => e.settle({ at: T0 + TERM + 10, prev: T0 + TERM + 9 }), "WrongPriceTime");
  fails(() => e.settle({ at: T0 + TERM + HOUR + 1 }), "WrongPriceTime");
  fails(() => e.settle({ conf: 1_000_000_000 }), "PriceTooUncertain");
  fails(() => e.settle({ price: -5 }), "PriceTooUncertain");
  fails(() => e.resolve("propose", e.reporter, { reading: bn(1) }), "WrongSource");
  e.settle();
});

function reported(threshold: number, oracle: (e: Env) => Keypair = (e) => e.reporter) {
  const e = new Env();
  e.create({ source: { Reporter: {} }, oracle: oracle(e).publicKey.toBuffer(), comparator: { AtOrAbove: {} }, threshold, expo: 0, dispute: HOUR });
  e.buy(e.alice, "yes", usd(500));
  e.buy(e.bob, "no", usd(500));
  return e;
}

test("outage and gas markets: reporter proposes, then anyone finalizes", () => {
  for (const [threshold, reading, want] of [[60, 60, "YesWon"], [60, 59, "NoWon"], [120, 300, "YesWon"], [120, 28, "NoWon"]] as const) {
    const e = reported(threshold);
    fails(() => e.resolve("propose", e.reporter, { reading: bn(reading) }), "NotYetExpired");
    e.warp(T0 + TERM);
    fails(() => e.settle(), "WrongSource");
    fails(() => e.resolve("propose", e.mallory, { reading: bn(reading) }), "Unauthorized");
    fails(() => e.resolve("finalize", e.mallory), "NotProposed");
    e.resolve("propose", e.reporter, { reading: bn(reading) });
    fails(() => e.resolve("propose", e.reporter, { reading: bn(0) }), "NotActive");
    fails(() => e.resolve("finalize", e.mallory), "DisputeOpen");
    e.warp(T0 + TERM + HOUR);
    fails(() => e.resolve("dispute", e.creator), "DisputeClosed");
    e.resolve("finalize", e.mallory);
    assert.equal(e.status(), want);
    e.redeem(want === "YesWon" ? e.alice : e.bob);
  }
});

test("a disputed reading voids: both sides redeem at the opening price", () => {
  const e = reported(60);
  e.warp(T0 + TERM);
  e.resolve("propose", e.reporter, { reading: bn(999) });
  fails(() => e.resolve("dispute", e.mallory), "Unauthorized");
  e.resolve("dispute", e.creator);
  assert.equal(e.status(), "Void");
  const [a, b] = [e.cash(e.alice), e.cash(e.bob)];
  e.redeem(e.alice);
  e.redeem(e.bob);
  assert.ok(Math.abs(e.cash(e.alice) - a - usd(110)) < 1000);
  assert.ok(Math.abs(e.cash(e.bob) - b - usd(390)) < 1000);
  e.remove(e.creator, e.p(e.creator).lp);
  e.redeem(e.creator);
  assert.ok(e.tokens(e.vault) < 10);
});

test("funds are never stuck if no reading arrives", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(500));
  e.warp(T0 + TERM + 7 * 86400 - 1);
  fails(() => e.resolve("void_stale", e.mallory), "NotYetExpired");
  e.warp(T0 + TERM + 7 * 86400);
  e.resolve("void_stale", e.mallory);
  e.redeem(e.alice);
});

test("LPs earn fees, cannot dilute each other, and cannot empty a live pool", () => {
  const e = new Env();
  e.create();
  const start = e.cash(e.bob);
  e.add(e.bob, usd(10_000));
  e.remove(e.bob, e.p(e.bob).lp);
  const p = e.p(e.bob);
  e.trade("merge", e.bob, { amount: bn(Math.min(p.yes, p.no)) });
  assert.ok(e.cash(e.bob) <= start && start - e.cash(e.bob) < 100);
  fails(() => e.remove(e.creator, e.p(e.creator).lp), "PoolWouldBeEmpty");
  fails(() => e.remove(e.mallory, 1), "NotEnoughShares");
  e.buy(e.alice, "yes", usd(1000));
  e.sell(e.alice, "yes", usd(1000));
  assert.ok(num(e.m().yes_idle) > usd(4));
  e.solvent([e.creator, e.alice, e.bob]);
});

test("random sequences stay solvent under every outcome", () => {
  // BigInt LCG: float maths here has been seen to return NaN after the native VM runs.
  let seed = 99n;
  const rnd = () => Number((seed = (seed * 1103515245n + 12345n) % 2147483648n)) / 2147483648;
  let done = 0;
  for (let run = 0; run < 30; run++) {
    const e = new Env();
    const people = [e.creator, e.alice, e.bob];
    const isVoid = run % 3 === 2;
    e.create({ price: 0.05 + rnd() * 0.9, deposit: usd(50 + rnd() * 100_000) });
    let t = T0;
    for (let i = 0; i < 60; i++) {
      e.warp((t += Math.floor(rnd() * HOUR)));
      const who = people[Math.floor(rnd() * 3)];
      const side: Side = rnd() < 0.5 ? "yes" : "no";
      const size = 1 + Math.floor(usd(10 ** (rnd() * 5 - 1)));
      const h = e.p(who);
      try {
        [
          () => e.buy(who, side, size),
          () => e.sell(who, side, Math.ceil(h[side] * rnd())),
          () => e.add(who, size),
          () => e.remove(who, Math.ceil(h.lp * rnd())),
          () => e.trade("split", who, { amount: bn(size) }),
          () => e.trade("merge", who, { amount: bn(Math.ceil(Math.min(h.yes, h.no) * rnd())) }),
        ][Math.floor(rnd() * 6)]();
        done++;
      } catch (x: any) {
        assert.match(x.message, /PriceOutOfRange|NotEnoughShares|ZeroAmount|PoolWouldBeEmpty|insufficient funds/, x.message);
      }
      e.solvent(people);
    }
    if (isVoid) {
      e.warp(T0 + TERM + 8 * 86400);
      e.resolve("void_stale", e.mallory);
    } else {
      e.warp(T0 + TERM + 60);
      e.settle({ price: run % 3 === 0 ? 1_000_000_000 : 90_000_000_000, conf: 0 });
    }
    for (const k of people) {
      if (e.p(k).lp) e.remove(k, e.p(k).lp);
      const h = e.p(k);
      const due = isVoid ? h.yes + h.no : e.status() === "YesWon" ? h.yes : h.no;
      if (due > 1) e.redeem(k);
    }
    assert.ok(e.tokens(e.vault) <= 10, `left ${e.tokens(e.vault)}`);
  }
  assert.ok(done > 700, `only ${done} actions succeeded`);
});

test("stays well inside the default compute limit", () => {
  const e = new Env();
  e.create();
  e.buy(e.alice, "yes", usd(20_000));
  e.buy(e.bob, "no", usd(90_000));
  e.sell(e.alice, "yes", usd(20_000));
  e.add(e.alice, usd(1000));
  console.log("max compute units:", e.maxCu);
  assert.ok(e.maxCu < 150_000);
});

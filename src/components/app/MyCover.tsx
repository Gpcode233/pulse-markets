"use client";
import * as React from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { Button } from "@/components/ui/button";
import { Thermal } from "@/components/thermal/Thermal";
import { useWalletUi } from "@/components/providers/WalletProvider";
import { SLIPPAGE } from "@/components/app/GetCover";
import { exact, tx, type Holding, type Run } from "@/lib/chain";
import { statusLine, type View } from "@/lib/markets";
import { canTrade, payout, quoteSell, removeLiquidity, type Side } from "@/lib/pmAmm";
import { formatUsd } from "@/lib/utils";
import { predictClaimIxs, predictSellIxs, quotePredictSell, type PredictHolding } from "@/lib/predict";

const VOID_AFTER = 7 * 86_400_000;
const DUST = 0.000001;

interface Props {
  now: number;
  views: View[];
  holdings: Holding[] | null;
  connected: boolean;
  predictHoldings: PredictHolding[];
  run: Run;
  onBrowse: () => void;
}

export function MyCover({ now, views, holdings, connected, predictHoldings, run, onBrowse }: Props) {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const { setOpen } = useWalletUi();
  const [busy, setBusy] = React.useState<string | null>(null);

  if (!connected) {
    return (
      <Empty title="Connect to see your positions" body="Your positions live in your wallet on Solana. Connect it to track, sell and claim them here.">
        <Button variant="orange" size="lg" className="mt-6" onClick={() => setOpen("connect")}>Connect wallet</Button>
      </Empty>
    );
  }
  if (holdings === null) return <div className="panel h-[320px] animate-pulse" aria-busy="true" aria-label="Loading positions" />;

  const rows = holdings
    .map((h) => ({ h, v: views.find((v) => v.m.address.equals(h.market)) }))
    .filter((r): r is { h: Holding; v: View } => !!r.v && (r.h.yes > DUST || r.h.no > DUST || r.h.lp > DUST));

  if (!rows.length && !predictHoldings.length) {
    return (
      <Empty title="No positions yet" body="When you pick a side, you can track it, sell it and claim your payout here.">
        <Button variant="orange" size="lg" className="mt-6" onClick={onBrowse}>Choose a market</Button>
      </Empty>
    );
  }

  const act = async (key: string, label: string, build: Parameters<Run>[1]) => {
    setBusy(key);
    await run(label, build);
    setBusy(null);
  };

  return (
    <ul className="grid gap-4">
      {predictHoldings.map((p) => {
        const v = views.find((x) => x.m.address.toBase58() === p.mirror.pulse);
        const market = new PublicKey(p.mirror.predict);
        const winner = p.market.winningSide === 1 ? "yes" : p.market.winningSide === 2 ? "no" : null;
        const won = winner ? p[winner] : 0;
        return (
          <li key={p.mirror.predict} className="panel grid gap-3 p-3 sm:grid-cols-[150px_1fr] sm:gap-5">
            <span className="block self-start overflow-hidden rounded-[17px] bg-[#e4e7f5]"><Thermal shape={v?.shape ?? "umbrella"} className="h-[130px] w-full" /></span>
            <div className="p-2">
              <p className="text-sm font-semibold uppercase tracking-[0.08em] text-muted-ink">On PREDICT pm-AMM</p>
              <h2 className="text-[24px] font-semibold leading-tight">{v?.question ?? p.mirror.name}</h2>
              <ul className="mt-4 grid gap-2">
                {(["yes", "no"] as Side[]).filter((s) => p[s] > DUST).map((s) => {
                  const q = p.market.resolved ? null : quotePredictSell(p.market, s, p[s]);
                  const key = `${p.mirror.predict}:sell:${s}`;
                  return (
                    <li key={s} className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] bg-canvas p-4">
                      <p className="tabular text-[15px]">
                        <b className={`mr-2 rounded-full px-3 py-1 ${s === "yes" ? "bg-signal-orange-soft text-[#9c2a0c]" : "bg-indigo-navy/8"}`}>{s === "yes" ? "Yes" : "No"}</b>
                        {p.market.resolved ? "Held" : "Could pay"} {formatUsd(p[s])}
                      </p>
                      {q !== null && (
                        <Button variant="secondary" disabled={busy !== null} onClick={() => act(key, "Sold on PREDICT", async () => (await predictSellIxs(connection, publicKey!, market, p.market, s, p[s])) ?? [])}>
                          {busy === key ? "Confirm in wallet…" : `Sell for ${formatUsd(q)}`}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {won > DUST && (
                  <Button variant="orange" size="lg" disabled={busy !== null} onClick={() => act(`${p.mirror.predict}:claim`, `Claimed ${formatUsd(won)}`, () => predictClaimIxs(connection, publicKey!, market))}>
                    {busy === `${p.mirror.predict}:claim` ? "Confirm in wallet…" : `Claim ${formatUsd(won)}`}
                  </Button>
                )}
                {winner && won <= DUST && <p className="text-[15px]">This side lost. Nothing to claim.</p>}
                {!winner && Date.now() / 1000 >= p.market.endTs.toNumber() && <p className="text-[15px]">Ended. Pulse resolves it once the result is final.</p>}
              </div>
            </div>
          </li>
        );
      })}
      {rows.map(({ h, v }) => {
        const m = v.m;
        const pool = m.pool;
        const id = m.address.toBase58();
        const trading = canTrade(pool, now);
        const settled = m.status === "yes" || m.status === "no" || m.status === "void";
        const due = payout(pool, h.yes, h.no);
        const sides = (["yes", "no"] as Side[]).filter((s) => h[s] > DUST);
        const pairs = exact(Math.min(h.yes, h.no));
        // While trading, the pool must keep at least $1 of LP shares.
        const lpOut = trading ? Math.min(h.lp, exact(pool.lpShares - 1)) : h.lp;
        const out = lpOut > 0 ? removeLiquidity(pool, lpOut, now) : null;
        const canFinalize = m.status === "proposed" && now >= m.proposedAt + m.disputeSecs * 1000;
        const canVoid = m.status === "active" && now >= pool.expiryTs + VOID_AFTER;
        return (
          <li key={id} className="panel grid gap-3 p-3 sm:grid-cols-[150px_1fr] sm:gap-5">
            <span className="block self-start overflow-hidden rounded-[17px] bg-[#e4e7f5]"><Thermal shape={v.shape} className="h-[130px] w-full" /></span>
            <div className="p-2">
              <h2 className="text-[24px] font-semibold leading-tight">{v.question}</h2>
              <p className="mt-1 text-[15px] text-muted-ink">{statusLine(v, now)}</p>

              <ul className="mt-4 grid gap-2">
                {sides.map((s) => {
                  const q = trading ? quoteSell(pool, s, h[s], now) : null;
                  const key = `${id}:sell:${s}`;
                  return (
                    <li key={s} className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] bg-canvas p-4">
                      <p className="tabular text-[15px]">
                        <b className={`mr-2 rounded-full px-3 py-1 ${s === "yes" ? "bg-signal-orange-soft text-[#9c2a0c]" : "bg-indigo-navy/8"}`}>{s === "yes" ? "Yes" : "No"}</b>
                        {settled ? "Held" : "Could pay"} {formatUsd(h[s])}
                      </p>
                      {trading && (
                        <Button variant="secondary" disabled={!q || busy !== null} onClick={() => q && act(key, "Sold", () => tx.sell(publicKey!, m, s, exact(h[s]), q.net * (1 - SLIPPAGE)))}>
                          {busy === key ? "Confirm in wallet…" : q ? `Sell for ${formatUsd(q.net)}` : "Can’t sell now"}
                        </Button>
                      )}
                    </li>
                  );
                })}
                {!settled && pairs >= 0.01 && (
                  <li className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] bg-canvas p-4">
                    <p className="text-[15px]">You hold both sides. Swap matching pairs back to USDC at $1 each.</p>
                    <Button variant="secondary" disabled={busy !== null} onClick={() => act(`${id}:merge`, "Turned into USDC", () => tx.merge(publicKey!, m, pairs))}>
                      {busy === `${id}:merge` ? "Confirm in wallet…" : `Get ${formatUsd(pairs)}`}
                    </Button>
                  </li>
                )}
                {h.lp > DUST && (
                  <li className="flex flex-wrap items-center justify-between gap-3 rounded-[17px] bg-canvas p-4">
                    <p className="tabular text-[15px]">
                      <b className="mr-2">Funding both sides</b>
                      {((h.lp / pool.lpShares) * 100).toFixed(2)}% of the pool
                    </p>
                    <Button
                      variant="secondary"
                      disabled={!out || busy !== null}
                      onClick={() => out && act(`${id}:lp`, "Taken out of the pool", () => tx.removeLiquidity(publicKey!, m, exact(lpOut), out.yes * (1 - SLIPPAGE), out.no * (1 - SLIPPAGE)))}
                    >
                      {busy === `${id}:lp` ? "Confirm in wallet…" : out ? "Take out" : "Can’t take out yet"}
                    </Button>
                  </li>
                )}
              </ul>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {settled && due >= 0.000001 && (
                  <Button variant="orange" size="lg" disabled={busy !== null} onClick={() => act(`${id}:redeem`, `Claimed ${formatUsd(due)}`, () => tx.redeem(publicKey!, m))}>
                    {busy === `${id}:redeem` ? "Confirm in wallet…" : `Claim ${formatUsd(due)}`}
                  </Button>
                )}
                {settled && sides.length > 0 && due < 0.000001 && <p className="text-[15px]">This side lost. Nothing to claim.</p>}
                {canFinalize && (
                  <Button variant="primary" disabled={busy !== null} onClick={() => act(`${id}:fin`, "Result confirmed", () => tx.finalize(publicKey!, m))}>
                    Confirm the reported result
                  </Button>
                )}
                {canVoid && (
                  <Button variant="secondary" disabled={busy !== null} onClick={() => act(`${id}:void`, "Market cancelled", () => tx.voidStale(publicKey!, m))}>
                    No result after 7 days: cancel and refund
                  </Button>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Empty({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className="panel px-6 pb-14 pt-6 text-center">
      <Thermal shape="umbrella" className="mx-auto aspect-square w-full max-w-[280px]" />
      <h2 className="text-[30px] font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-[40ch] text-[17px] text-muted-ink">{body}</p>
      {children}
    </div>
  );
}

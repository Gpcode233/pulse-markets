"use client";
import * as React from "react";
import { IconCheck, IconLoader2 } from "@tabler/icons-react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { HeatGauge } from "@/components/HeatGauge";
import { Specimen } from "@/components/Specimen";
import { tx, type Run } from "@/lib/chain";
import { cents, endsOn, SIDE_LABEL, statusLine, type View } from "@/lib/markets";
import { canTrade, price, quoteBuy, type Pool, type Side } from "@/lib/pmAmm";
import { cn, formatUsd } from "@/lib/utils";
import { predictBuyIxs, predictYesPrice, quotePredictBuy, type Mirror, type PredictQuote } from "@/lib/predict";

const SIDES: Side[] = ["yes", "no"];
/** Extra the price may move between review and confirmation. */
export const SLIPPAGE = 0.01;

/** Largest payout the pool can quote right now, rounded down to a whole dollar. */
export function maxPayout(pool: Pool, side: Side, now: number): number {
  let lo = 0;
  let hi = Math.max(1, pool.collateral * 4);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (quoteBuy(pool, side, mid, now)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo);
}

const niceSteps = (max: number) => {
  const out = new Set<number>();
  for (const f of [0.1, 0.25, 0.5, 1]) {
    const v = max * f;
    const step = v >= 1000 ? 100 : v >= 100 ? 10 : 1;
    const r = Math.floor(v / step) * step;
    if (r >= 1) out.add(r);
  }
  return [...out];
};

interface Props {
  now: number;
  views: View[];
  selected: View;
  side: Side;
  onSelect: (id: string) => void;
  onSide: (side: Side) => void;
  run: Run;
  /** PREDICT pm-AMM mirror of the selected market, if one exists. */
  predictMarket: MarketAccount | null;
  mirror: Mirror | null;
  onDone: () => void;
}

type Venue = "pulse" | "predict";

export function GetCover({ now, views, selected, side, onSelect, onSide, run, predictMarket, mirror, onDone }: Props) {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const [venueWanted, setVenue] = React.useState<Venue>("pulse");
  const venue: Venue = mirror && predictMarket ? venueWanted : "pulse";
  const [predictQuoted, setPredictQuoted] = React.useState<PredictQuote | null>(null);
  const pool = selected.m.pool;
  const cap = Math.min(5000, maxPayout(pool, side, now));
  const [payout, setPayout] = React.useState(100);
  const amount = Math.max(0, Math.min(payout, cap));
  const [step, setStep] = React.useState<"closed" | "review" | "busy" | "done">("closed");
  const [quoted, setQuoted] = React.useState({ total: 0, shares: 0 });
  const quoteRef = React.useRef<HTMLElement>(null);
  const pulseQuote = amount > 0 ? quoteBuy(pool, side, amount, now) : null;
  const pq = venue === "predict" && predictMarket && amount > 0 ? quotePredictBuy(predictMarket, side, amount, Math.floor(now / 1000)) : null;
  const quote = venue === "predict" ? (pq ? { total: pq.cost } : null) : pulseQuote;
  const sidePrice = (s: Side) => {
    if (venue !== "predict" || !predictMarket) return cents(pool, s);
    const y = predictYesPrice(predictMarket);
    return `${Math.round((s === "yes" ? y : 1 - y) * 100)}¢`;
  };
  const open = canTrade(pool, now);
  const word = side === "yes" ? "Yes" : "No";
  const variant = side === "yes" ? "orange" : "primary";
  const steps = niceSteps(cap);

  const confirm = async () => {
    setStep("busy");
    const maxCost = quoted.total * (1 + SLIPPAGE) + 0.01;
    const ok = venue === "predict" && mirror && predictMarket && predictQuoted
      ? await run(`Bought ${word} on PREDICT pm-AMM`, () => predictBuyIxs(connection, publicKey!, new PublicKey(mirror.predict), predictMarket, side, predictQuoted))
      : await run(`Bought ${word}`, () => tx.buy(publicKey!, selected.m, side, quoted.shares, maxCost));
    setStep(ok ? "done" : "review");
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1.25fr_1fr]">
      <div role="group" aria-label="Choose a market" className="grid gap-4">
        {views.map((v) => {
          const id = v.m.address.toBase58();
          const on = v === selected;
          const p = v.m.pool;
          return (
            <button
              key={id}
              aria-pressed={on}
              onClick={() => {
                onSelect(id);
                // On phones the quote sits below the list, so bring it to the person.
                if (window.matchMedia("(max-width: 1023px)").matches) quoteRef.current?.scrollIntoView({ block: "start" });
              }}
              className={cn("panel press grid w-full grid-cols-[84px_minmax(0,1fr)] gap-x-4 gap-y-3 p-3 text-left sm:grid-cols-[170px_minmax(0,1fr)] sm:gap-x-6", on ? "ring-2 ring-ink" : "hover:shadow-[var(--shadow-xl-2)]")}
            >
              <Specimen kind={v.shape} className="h-[84px] self-start rounded-[12px] sm:row-span-2 sm:h-full sm:min-h-[150px]" />
              <span className="block min-w-0 pr-1 pt-1 sm:pr-2 sm:pt-2">
                <span className="flex items-start justify-between gap-3">
                  <span className="font-[family-name:var(--font-display)] text-[20px] font-medium leading-tight tracking-[-0.03em] sm:text-[22px]">{v.question}</span>
                  <span aria-hidden className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border", on ? "border-ink bg-ink text-white" : "border-ink/30")}>
                    {on && <IconCheck size={15} stroke={3} />}
                  </span>
                </span>
                <span className="mt-2 flex flex-wrap gap-2 text-sm font-medium">
                  <span className="tabular rounded-full bg-meadow px-3 py-1 text-deep-forest">Yes {cents(p, "yes")}</span>
                  <span className="tabular rounded-full bg-lavender px-3 py-1 text-iris">No {cents(p, "no")}</span>
                  <span className="tabular rounded-full px-1 py-1 font-medium text-lichen">{formatUsd(p.collateral, 0)} backing</span>
                </span>
              </span>
              <span className="col-span-2 block px-1 pb-1 sm:col-span-1 sm:col-start-2 sm:px-0 sm:pb-2 sm:pr-2">
                <HeatGauge probability={price(p, "yes")} />
                <span className="mt-3 block text-sm text-lichen">{v.now}. {statusLine(v, now)}</span>
              </span>
            </button>
          );
        })}
      </div>

      <section ref={quoteRef} aria-label="Your quote" className="panel p-2 !shadow-[var(--shadow-xl-2)] sm:p-3 lg:sticky lg:top-[96px]">
        <div className="p-4 sm:p-5">
          <h2 className="text-[26px] font-medium leading-tight">{selected.question}</h2>
          <div role="group" aria-label="Pick a side" className="mt-4 grid grid-cols-2 gap-2">
            {SIDES.map((s) => (
              <button
                key={s}
                aria-pressed={s === side}
                onClick={() => onSide(s)}
                className={cn(
                  "press rounded-[12px] border px-3 py-3 text-left",
                  s !== side && "border-line hover:border-ink/40",
                  s === side && (s === "yes" ? "border-deep-forest bg-meadow text-deep-forest ring-1 ring-deep-forest" : "border-iris bg-lavender text-iris ring-1 ring-iris"),
                )}
              >
                <span className="block text-[15px] font-medium">{SIDE_LABEL[s]}</span>
                <span className="tabular block text-sm">{sidePrice(s)} per $1</span>
              </button>
            ))}
          </div>
          {mirror && predictMarket && (
            <div role="group" aria-label="Where to trade" className="mt-3 grid grid-cols-2 gap-1 rounded-full border border-line p-1 text-[14px] font-medium">
              {(["pulse", "predict"] as const).map((v) => (
                <button key={v} aria-pressed={venue === v} onClick={() => setVenue(v)} className={cn("press rounded-full px-3 py-2", venue === v ? "bg-ink text-white" : "text-lichen hover:text-ink")}>
                  {v === "pulse" ? `Pulse pool · ${pool.feeBps / 100}% fee` : "PREDICT pm-AMM · 2% fee"}
                </button>
              ))}
            </div>
          )}
          <p className="mt-3 text-[15px] leading-relaxed text-lichen">{selected.rule[side]}</p>
          <p id="payout-label" className="mt-5 font-medium">How much would you want to receive?</p>
          <p className="tabular mt-2 font-[family-name:var(--font-display)] text-[46px] font-medium leading-none tracking-[-0.045em] sm:text-[56px]">{formatUsd(amount, 0)}</p>
          {cap >= 1 ? (
            <>
              <Slider aria-labelledby="payout-label" className="mt-6" min={1} max={cap} step={1} value={[amount]} onValueChange={([v]) => setPayout(v)} />
              <div className="mt-4 grid grid-cols-4 gap-2">
                {steps.map((a) => (
                  <button key={a} aria-pressed={a === amount} onClick={() => setPayout(a)} className={cn("press tabular rounded-full border py-2.5 text-[15px] font-medium", a === amount ? "border-ink bg-ink text-white" : "border-line hover:border-ink/40")}>
                    {formatUsd(a, 0)}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="mt-4 text-[15px] text-lichen">This side can’t take new trades right now.</p>
          )}
        </div>
        <dl className="rounded-[12px] bg-parchment p-5 text-[16px]">
          <div className="flex items-baseline justify-between"><dt>You pay today</dt><dd className="tabular text-[26px] font-medium">{quote ? formatUsd(quote.total) : "Not available"}</dd></div>
          <div className="mt-3 flex justify-between"><dt className="text-lichen">If you’re right, you get</dt><dd className="tabular font-medium text-deep-forest">{formatUsd(amount, 0)}</dd></div>
          <div className="mt-3 flex justify-between"><dt className="text-lichen">If you’re wrong, you lose</dt><dd className="tabular font-medium">{quote ? formatUsd(quote.total) : "–"}</dd></div>
          <div className="mt-3 flex justify-between gap-4"><dt className="text-lichen">Ends</dt><dd className="text-right font-medium">{endsOn(pool.expiryTs)}</dd></div>
        </dl>
        <div className="px-2 pb-2 pt-4">
          <Button variant={variant} size="lg" className="h-14 w-full text-[17px]" disabled={!quote} onClick={() => { if (quote) { setQuoted({ total: quote.total, shares: pq ? pq.shares : amount }); setPredictQuoted(pq); setStep("review"); } }}>
            {!open ? "Trading has closed" : quote ? `Review ${word}` : "Not available"}
          </Button>
          <details className="mt-3 px-2 text-[15px]">
            <summary className="list-none py-2 font-medium underline underline-offset-[0.25em]">How is my price set?</summary>
            <p className="pb-2 leading-relaxed text-lichen">
              {venue === "predict"
                ? "This trade goes to the same market on the PREDICT pm-AMM, a shared Solana pool with its own liquidity. Pulse resolves it from the same Pyth price or reporter result as the Pulse market. The price includes PREDICT's 2% fee."
                : `People on both sides set it. Buying Yes makes Yes dearer and No cheaper, and the other way round. Larger amounts move the price more. The price includes a ${pool.feeBps / 100}% fee for the people funding the market.`}
            </p>
          </details>
        </div>
      </section>

      <Dialog open={step !== "closed"} onOpenChange={(o) => !o && step !== "busy" && setStep("closed")}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          {step === "done" ? (
            <div className="text-center">
              <Specimen kind={selected.shape} className="mx-auto mb-6 aspect-square w-[150px] rounded-full" />
              <DialogTitle className="text-[32px]">{side === "yes" ? "You’re covered" : "You’re on No"}</DialogTitle>
              <DialogDescription className="mt-2 text-[16px]">You get {formatUsd(quoted.shares, 0)} if you’re right. Ends {endsOn(pool.expiryTs)}.</DialogDescription>
              <Button size="lg" className="mt-6 w-full" onClick={() => { setStep("closed"); onDone(); }}>See my positions</Button>
            </div>
          ) : (
            <>
              <DialogTitle className="pr-8">{word}: {selected.question}</DialogTitle>
              <DialogDescription className="mt-2 text-[16px] leading-relaxed">{selected.rule[side]}</DialogDescription>
              <dl className="mt-5 grid grid-cols-2 gap-2">
                <div className="rounded-[12px] bg-parchment p-4"><dt className="text-sm text-lichen">You pay</dt><dd className="tabular text-2xl font-medium">{formatUsd(quoted.total)}</dd></div>
                <div className="rounded-[12px] bg-meadow p-4 text-deep-forest"><dt className="text-sm">You could get</dt><dd className="tabular text-2xl font-medium">{formatUsd(quoted.shares, 0)}</dd></div>
              </dl>
              <p className="mt-4 text-[15px] leading-relaxed text-lichen">
                {venue === "predict"
                  ? <>Trades on the PREDICT pm-AMM. If the price moves before your wallet confirms, you get at least {formatUsd((predictQuoted?.minOutRaw ?? 0) / 1e6, 0)} of payout, or nothing happens.</>
                  : <>If the price moves before your wallet confirms, you pay at most {formatUsd(quoted.total * (1 + SLIPPAGE) + 0.01)}, or nothing happens.</>} If you’re wrong, you lose what you paid. You can sell before trading closes. This is a prediction market event contract, not an insurance policy.
              </p>
              <Button variant={variant} size="lg" className="mt-6 h-14 w-full text-[17px]" disabled={step === "busy"} onClick={confirm}>
                {step === "busy" ? <><IconLoader2 size={20} className="animate-spin" />Confirm in your wallet</> : publicKey ? `Buy ${word} for ${formatUsd(quoted.total)}` : "Connect wallet to buy"}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

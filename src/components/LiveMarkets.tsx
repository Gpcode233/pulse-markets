"use client";
import * as React from "react";
import Link from "next/link";
import { IconArrowRight, IconCheck, IconCornerDownRight } from "@tabler/icons-react";
import { HeatGauge } from "@/components/HeatGauge";
import { KindIcon, TRAY } from "@/components/Specimen";
import { Slider } from "@/components/ui/slider";
import { CLUSTER } from "@/lib/chain";
import { describe, FEED_BY_SYMBOL, statusLine, type View } from "@/lib/markets";
import { canTrade, price, quoteBuy, type Side } from "@/lib/pmAmm";
import { useMarkets, useNow, usePythPrices } from "@/lib/useChain";
import { cn, formatUsd } from "@/lib/utils";

interface Live {
  views: View[] | null;
  now: number | null;
  prices: Record<string, number>;
}

const Ctx = React.createContext<Live>({ views: null, now: null, prices: {} });
const SOL = FEED_BY_SYMBOL.SOL;

/** One RPC poll for the whole landing page. */
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const markets = useMarkets();
  const now = useNow();
  const prices = usePythPrices([SOL, ...(markets.data ?? []).filter((m) => m.settlement === "pyth").map((m) => m.oracle)]);
  const value = React.useMemo<Live>(() => {
    if (!markets.data || now === null) return { views: null, now, prices };
    // Open markets first, then the rest.
    const views = markets.data.map((m) => describe(m, prices)).sort((a, b) => Number(canTrade(b.m.pool, now)) - Number(canTrade(a.m.pool, now)));
    return { views, now, prices };
  }, [markets.data, now, prices]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const useLive = () => React.useContext(Ctx);
const cost = (v: View, side: Side, payout: number, now: number) => quoteBuy(v.m.pool, side, payout, now)?.total;
const href = (v: View, extra = "") => `/app?market=${v.m.address.toBase58()}${extra}`;
const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Device-frame contents for the hero: the live market tree, like a goal list. */
export function HeroDevice() {
  const { views, now } = useLive();
  const open = views?.filter((v) => canTrade(v.m.pool, now!)) ?? [];
  const [lead, ...rest] = open;
  const pay = lead && now ? cost(lead, "yes", 100, now) : undefined;
  return (
    <div className="rounded-[20px] bg-white p-3 shadow-[var(--shadow-xl-2)] sm:p-4">
      <div className="flex items-center justify-between px-1 pb-3">
        <p className="flex items-center gap-2 text-[13px] font-medium text-lichen"><span aria-hidden className="h-2 w-2 rounded-full bg-deep-forest" />Live on Solana {CLUSTER}</p>
        <p className="eyebrow text-mist">Chance</p>
      </div>
      {!views ? (
        <div className="grid gap-2" aria-busy="true" aria-label="Loading markets">
          {[0, 1, 2].map((i) => <div key={i} className={cn("h-[52px] animate-pulse rounded-[12px] bg-parchment", i && "ml-6")} />)}
        </div>
      ) : !lead ? (
        <p className="rounded-[12px] bg-parchment p-4 text-[15px] text-lichen">Markets open soon.</p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Row v={lead} />
          {rest.slice(0, 3).map((v) => (
            <li key={v.m.address.toBase58()} className="flex items-center gap-1.5">
              <IconCornerDownRight aria-hidden size={16} className="ml-2 shrink-0 text-mist" />
              <ul className="min-w-0 flex-1"><Row v={v} /></ul>
            </li>
          ))}
        </ul>
      )}
      {lead && (
        <Link href={href(lead)} className="group press mt-3 grid grid-cols-[1fr_1fr_auto] items-center gap-2 rounded-[14px] bg-parchment p-2 pl-4">
          <span className="text-[13px] text-lichen">You pay<b className="tabular block text-[20px] font-medium text-ink">{pay !== undefined ? formatUsd(pay) : "–"}</b></span>
          <span className="text-[13px] text-lichen">If it happens<b className="tabular block text-[20px] font-medium text-deep-forest">$100.00</b></span>
          <span className="btn-ink whitespace-nowrap !px-4 !py-3 !text-[14px]">Get covered</span>
        </Link>
      )}
    </div>
  );
}

function Row({ v }: { v: View }) {
  const p = price(v.m.pool, "yes");
  return (
    <li>
      <Link href={href(v)} className="press flex items-center gap-3 rounded-[12px] bg-white p-2.5 shadow-[var(--shadow-md)] hover:bg-parchment">
        <KindIcon kind={v.shape} size={30} />
        <span className="min-w-0 flex-1 line-clamp-2 text-[14px] font-medium leading-snug sm:line-clamp-1">{v.question}</span>
        <span className="tabular hidden rounded-full bg-meadow px-2 py-0.5 text-[12px] font-medium text-deep-forest sm:inline">Yes {Math.round(p * 100)}¢</span>
        <span className="tabular w-10 text-right text-[13px] text-lichen">{pct(p)}</span>
      </Link>
    </li>
  );
}

/* ---------- Bento contents: product UI embedded in pastel cards ---------- */

export function BentoMarkets() {
  const { views, now } = useLive();
  return (
    <div className="rounded-[16px] bg-white p-4 shadow-[var(--shadow-xl-2)] sm:p-5">
      <div className="flex items-center justify-between">
        <p className="text-[17px] font-medium">Open markets</p>
        <p className="eyebrow text-mist">Yes · No per $1</p>
      </div>
      <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] divide-y divide-line">
        {(views ?? [null, null, null]).slice(0, 4).map((v, i) =>
          v ? (
            <li key={v.m.address.toBase58()} className="grid grid-cols-[auto_1fr_auto] items-center gap-3 py-3">
              <KindIcon kind={v.shape} size={34} />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{v.question}</span>
                <span className="block truncate text-[12px] text-lichen">{statusLine(v, now!)}</span>
              </span>
              <span className="tabular flex gap-1.5 text-[12px] font-medium">
                <span className="rounded-full bg-meadow px-2 py-1 text-deep-forest">{Math.round(price(v.m.pool, "yes") * 100)}¢</span>
                <span className="rounded-full bg-lavender px-2 py-1 text-iris">{Math.round(price(v.m.pool, "no") * 100)}¢</span>
              </span>
            </li>
          ) : (
            <li key={i} className="py-3"><span className="block h-[34px] animate-pulse rounded-[10px] bg-parchment" /></li>
          ),
        )}
      </ul>
    </div>
  );
}

export function BentoPayout() {
  const { views, now } = useLive();
  const v = views?.find((x) => canTrade(x.m.pool, now!));
  const [amount, setAmount] = React.useState(100);
  const pay = v && now ? cost(v, "yes", amount, now) : undefined;
  return (
    <div className="rounded-[16px] bg-white p-4 shadow-[var(--shadow-xl-2)]">
      <p id="bento-payout" className="eyebrow text-mist">Payout if it happens</p>
      <p className="tabular mt-1 text-[40px] font-medium leading-none tracking-[-0.03em]">{formatUsd(amount, 0)}</p>
      <Slider aria-labelledby="bento-payout" className="mt-4" min={10} max={500} step={10} value={[amount]} onValueChange={([a]) => setAmount(a)} />
      <div className="mt-4 flex items-center justify-between rounded-[12px] bg-parchment px-3 py-2.5 text-[14px]">
        <span className="text-lichen">You pay today</span>
        <b className="tabular font-medium">{pay !== undefined ? formatUsd(pay) : "–"}</b>
      </div>
    </div>
  );
}

export function BentoPool() {
  const { views } = useLive();
  const total = views?.reduce((s, v) => s + v.m.pool.collateral, 0);
  const lead = views?.[0];
  const fee = lead ? lead.m.pool.feeBps / 100 : 1;
  const yes = lead ? price(lead.m.pool, "yes") : 0.5;
  return (
    <div className="rounded-[16px] bg-white p-4 shadow-[var(--shadow-xl-2)]">
      <p className="text-[15px] font-medium">Liquidity pool</p>
      <dl className="mt-3 grid gap-2 text-[13px]">
        <div className="flex justify-between"><dt className="eyebrow text-mist">Backing all markets</dt><dd className="tabular font-medium">{total !== undefined ? formatUsd(total, 0) : "–"}</dd></div>
        <div className="flex justify-between"><dt className="eyebrow text-mist">Fee per trade</dt><dd className="tabular font-medium">{fee}%</dd></div>
        <div className="flex justify-between"><dt className="eyebrow text-mist">Depth</dt><dd className="font-medium">Grows as time runs out</dd></div>
      </dl>
      {lead && (
        <div className="mt-3 rounded-[12px] bg-lavender/50 p-3">
          <p className="flex justify-between text-[12px] font-medium text-iris"><span>Yes {pct(yes)}</span><span>No {pct(1 - yes)}</span></p>
          <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-iris" style={{ width: pct(yes) }} /></div>
          <p className="mt-2 truncate text-[12px] text-lichen">{lead.name}</p>
        </div>
      )}
    </div>
  );
}

export function BentoOracle() {
  const { prices } = useLive();
  const sol = prices[SOL];
  return (
    <div className="rounded-[16px] bg-white p-4 shadow-[var(--shadow-xl-2)]">
      <div className="flex items-center gap-3">
        <KindIcon kind="coin" size={36} />
        <div>
          <p className="text-[15px] font-medium">SOL / USD</p>
          <p className="text-[12px] text-lichen">Pyth price account, on-chain</p>
        </div>
      </div>
      <p className="tabular mt-3 text-[32px] font-medium tracking-[-0.03em]">{sol ? formatUsd(sol) : "…"}</p>
      <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-meadow px-2.5 py-1 text-[12px] font-medium text-deep-forest">
        <IconCheck size={13} stroke={2.5} />Settles itself at expiry
      </p>
    </div>
  );
}

export function BentoVenue() {
  const [venue, setVenue] = React.useState<"pulse" | "predict">("predict");
  return (
    <div className="rounded-[16px] bg-white p-4 shadow-[var(--shadow-xl-2)]">
      <p className="text-[15px] font-medium">Where to trade</p>
      <div role="group" aria-label="Where to trade" className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-parchment p-1 text-[13px] font-medium">
        {(["pulse", "predict"] as const).map((x) => (
          <button key={x} aria-pressed={venue === x} onClick={() => setVenue(x)} className={cn("press rounded-full px-2 py-2", venue === x ? "bg-ink text-white" : "text-lichen hover:text-ink")}>
            {x === "pulse" ? "Pulse pool" : "PREDICT"}
          </button>
        ))}
      </div>
      <p className="mt-3 text-[13px] leading-snug text-lichen">
        {venue === "pulse" ? "Pulse’s own pool. 1% fee to the people funding it." : "A mirror on PREDICT’s shared pm-AMM. 2% fee. Pulse resolves it from the same result."}
      </p>
    </div>
  );
}

/* ---------- Market cards: pastel tray with UI on top, words below ---------- */

export function MarketGrid() {
  const { views, now } = useLive();
  if (!views) {
    return (
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading markets">
        {[0, 1, 2].map((i) => <div key={i} className="panel h-[440px] animate-pulse" />)}
      </div>
    );
  }
  if (!views.length) {
    return <p className="panel mt-10 p-8 text-[17px] text-lichen">No markets are open on {CLUSTER} right now. Check back soon.</p>;
  }
  return (
    <>
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {views.map((v) => {
          const yes = cost(v, "yes", 100, now!);
          const no = cost(v, "no", 100, now!);
          const t = TRAY[v.shape];
          return (
            <Link key={v.m.address.toBase58()} href={href(v)} className="panel press group flex flex-col p-2 hover:shadow-[var(--shadow-xl-2)]">
              <span className={cn("relative block overflow-hidden rounded-[14px] px-5 pb-5 pt-5", t.tint)}>
                <span className="flex items-center justify-between">
                  <span className={cn("eyebrow", t.ink)}>{t.label}</span>
                  <span className="tabular text-[12px] text-lichen">{v.now}</span>
                </span>
                <span className="mt-4 block rounded-[12px] bg-white p-4 shadow-[var(--shadow-md)]">
                  <HeatGauge probability={price(v.m.pool, "yes")} />
                  <span className="mt-4 grid grid-cols-2 gap-2 text-[13px]">
                    <span className="rounded-[10px] bg-meadow/60 p-2.5 text-deep-forest">Yes for $100<b className="tabular block text-[18px] font-medium">{yes !== undefined ? formatUsd(yes, 0) : "–"}</b></span>
                    <span className="rounded-[10px] bg-lavender/70 p-2.5 text-iris">No for $100<b className="tabular block text-[18px] font-medium">{no !== undefined ? formatUsd(no, 0) : "–"}</b></span>
                  </span>
                </span>
              </span>
              <span className="flex grow flex-col px-4 pb-4 pt-5">
                <span className="flex items-start justify-between gap-3">
                  <span className="text-[22px] font-medium leading-tight tracking-[-0.02em]">{v.name}</span>
                  <span className="arrow-dot shrink-0"><IconArrowRight size={16} /></span>
                </span>
                <span className="mt-2 text-[15px] leading-snug text-lichen">{v.question}</span>
                <span className="mt-auto block pt-5 text-[13px] text-mist">{statusLine(v, now!)}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <p className="mt-5 text-sm text-lichen">Live prices from the on-chain pool. When the event looks more likely, Yes costs more and No costs less.</p>
    </>
  );
}


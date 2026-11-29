"use client";
import Link from "next/link";
import { IconArrowRight } from "@tabler/icons-react";
import { HeatGauge } from "@/components/HeatGauge";
import { Thermal } from "@/components/thermal/Thermal";
import { CLUSTER } from "@/lib/chain";
import { describe, statusLine, type View } from "@/lib/markets";
import { canTrade, price, quoteBuy, type Side } from "@/lib/pmAmm";
import { useMarkets, useNow, usePythPrices } from "@/lib/useChain";
import { formatUsd } from "@/lib/utils";

function useViews(): { views: View[] | null; now: number | null } {
  const markets = useMarkets();
  const now = useNow();
  const prices = usePythPrices((markets.data ?? []).filter((m) => m.settlement === "pyth").map((m) => m.oracle));
  if (!markets.data || now === null) return { views: null, now };
  // Open markets first, then the rest.
  const views = markets.data.map((m) => describe(m, prices)).sort((a, b) => Number(canTrade(b.m.pool, now)) - Number(canTrade(a.m.pool, now)));
  return { views, now };
}

const cost = (v: View, side: Side, payout: number, now: number) => quoteBuy(v.m.pool, side, payout, now)?.total;

export function HeroQuote() {
  const { views, now } = useViews();
  const v = views?.find((x) => canTrade(x.m.pool, now!) && cost(x, "yes", 100, now!) !== undefined);
  const pay = v && now ? cost(v, "yes", 100, now) : undefined;
  return (
    <div className="-mt-10 w-full rounded-[26px] bg-white p-2 text-indigo-ink shadow-[var(--shadow-xl-2)] lg:absolute lg:bottom-2 lg:left-0 lg:mt-0 lg:w-[290px]">
      <div className="px-4 pb-3 pt-3">
        <p className="flex items-center gap-1.5 text-sm text-muted-ink"><span aria-hidden className="h-2 w-2 rounded-full bg-seafoam-500" />Live on {CLUSTER}</p>
        <p className="text-[18px] font-semibold">{v ? v.name : views ? "Markets open soon" : "Loading…"}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <p className="rounded-[18px] bg-canvas p-3">You pay<b className="tabular mt-1 block text-xl">{pay !== undefined ? formatUsd(pay) : "–"}</b></p>
        <p className="rounded-[18px] bg-seafoam-50 p-3 text-seafoam-700">You could get<b className="tabular mt-1 block text-xl">$100</b></p>
      </div>
    </div>
  );
}

export function MarketGrid() {
  const { views, now } = useViews();
  if (!views) {
    return (
      <div className="mt-7 grid gap-4 sm:mt-10 md:grid-cols-2 lg:grid-cols-3 lg:gap-5" aria-busy="true" aria-label="Loading markets">
        {[0, 1, 2].map((i) => <div key={i} className="panel h-[420px] animate-pulse" />)}
      </div>
    );
  }
  if (!views.length) {
    return <p className="panel mt-7 p-8 text-[17px] text-muted-ink sm:mt-10">No markets are open on {CLUSTER} right now. Check back soon.</p>;
  }
  return (
    <>
      <div className="mt-7 grid gap-4 sm:mt-10 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
        {views.map((v) => {
          const yes = cost(v, "yes", 100, now!);
          const no = cost(v, "no", 100, now!);
          return (
            <Link key={v.m.address.toBase58()} href={`/app?market=${v.m.address.toBase58()}`} className="panel press group flex flex-col p-3 hover:border-indigo-navy/40">
              <span className="relative isolate block overflow-hidden rounded-[17px] bg-[#e4e7f5]">
                <Thermal shape={v.shape} className="mx-auto aspect-[16/10] w-full transition-transform duration-300 ease-out group-hover:scale-105 sm:aspect-[4/3]" />
              </span>
              <span className="flex grow flex-col p-4">
                <span className="font-[family-name:var(--font-display)] text-[26px] font-semibold tracking-[-0.03em]">{v.name}</span>
                <span className="mt-2 text-[16px] leading-relaxed text-muted-ink">{v.question} {v.now}.</span>
                <span className="mt-auto block pt-7"><HeatGauge probability={price(v.m.pool, "yes")} /></span>
                <span className="mt-3 block text-sm text-muted-ink">{statusLine(v, now!)}</span>
                <span className="mt-5 flex items-center justify-between border-t border-silver-lining pt-5 text-[16px]">
                  {yes !== undefined && no !== undefined ? (
                    <span>$100 payout: <b className="tabular">Yes {formatUsd(yes, 0)}</b>, <b className="tabular">No {formatUsd(no, 0)}</b></span>
                  ) : (
                    <span className="text-muted-ink">{canTrade(v.m.pool, now!) ? "See prices" : "View result"}</span>
                  )}
                  <IconArrowRight size={20} className="text-signal-orange transition-transform group-hover:translate-x-1" />
                </span>
              </span>
            </Link>
          );
        })}
      </div>
      <p className="mt-5 text-sm text-muted-ink">Live prices from the on-chain pool. A hotter gauge means the event looks more likely, so Yes costs more and No costs less.</p>
    </>
  );
}


"use client";
import * as React from "react";
import { IconCoins, IconRefresh, IconShieldCheck, IconUmbrella } from "@tabler/icons-react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { TopNav } from "@/components/TopNav";
import { Earn } from "@/components/app/Earn";
import { GetCover } from "@/components/app/GetCover";
import { MyCover } from "@/components/app/MyCover";
import { useWalletUi } from "@/components/providers/WalletProvider";
import { Thermal } from "@/components/thermal/Thermal";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { CLUSTER, PROGRAM_ID, explorer, send, type Run } from "@/lib/chain";
import { describe } from "@/lib/markets";
import type { Side } from "@/lib/pmAmm";
import { useHoldings, useMarkets, useNow, usePredict, usePythPrices } from "@/lib/useChain";

const TABS = [
  ["cover", "Markets", IconUmbrella],
  ["mine", "Positions", IconShieldCheck],
  ["earn", "Earn", IconCoins],
] as const;

const TITLES: Record<string, string> = { cover: "What do you think happens?", mine: "My positions", earn: "Earn" };

export default function AppPage() {
  const now = useNow();
  const [tab, setTab] = React.useState("cover");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [side, setSide] = React.useState<Side>("yes");
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { setOpen } = useWalletUi();
  const { push } = useToast();
  const markets = useMarkets();
  const holdings = useHoldings(publicKey);
  const predict = usePredict(markets.data, publicKey);
  const prices = usePythPrices((markets.data ?? []).filter((m) => m.settlement === "pyth").map((m) => m.oracle));
  const views = React.useMemo(() => (markets.data ?? []).map((m) => describe(m, prices)), [markets.data, prices]);
  const selected = views.find((v) => v.m.address.toBase58() === selectedId) ?? views[0];

  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("market")) setSelectedId(q.get("market"));
    if (q.get("side") === "no") setSide("no");
    if (q.get("tab") === "earn") setTab("earn");
  }, []);

  const run: Run = async (label, build) => {
    if (!publicKey) {
      setOpen("connect");
      return false;
    }
    try {
      const sig = await send(connection, publicKey, sendTransaction, await build());
      push({
        variant: "success",
        title: label,
        description: <a href={explorer(sig)} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-[0.2em]">View on Solana Explorer</a>,
      });
      await Promise.all([markets.refresh(), holdings.refresh(), predict.refresh()]);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      push({ variant: "warn", title: "That didn’t go through", description: /reject|cancel/i.test(msg) ? "You cancelled it in your wallet." : msg });
      await markets.refresh();
      return false;
    }
  };

  const loading = now === null || (markets.data === null && !markets.error);

  return (
    <>
      <TopNav />
      <main className="mx-auto min-h-dvh max-w-[1240px] px-5 pb-32 pt-7 sm:pt-10">
        <Tabs value={tab} onValueChange={setTab}>
          <div className="mb-6 flex flex-wrap items-end justify-between gap-5 sm:mb-8">
            <h1 className="display-2">{TITLES[tab]}</h1>
            <TabsList className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 grid grid-cols-3 rounded-full border border-silver-lining bg-white p-1.5 shadow-[var(--shadow-xl-2)] md:static md:inline-grid md:shadow-none">
              {TABS.map(([id, label, Icon]) => (
                <TabsTrigger key={id} value={id} className="h-11 gap-2 rounded-full px-3 text-[14px] font-semibold data-[state=active]:bg-indigo-navy data-[state=active]:text-white sm:px-5 sm:text-[15px]">
                  <Icon size={18} stroke={2.2} />{label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          {loading ? (
            <div className="panel h-[480px] animate-pulse" aria-busy="true" aria-label="Loading markets" />
          ) : markets.error && !markets.data ? (
            <div className="panel p-8 text-center">
              <h2 className="text-[26px] font-semibold">Couldn’t reach Solana {CLUSTER}</h2>
              <p className="mx-auto mt-2 max-w-[44ch] text-muted-ink">{markets.error}</p>
              <Button className="mt-5" onClick={markets.refresh}><IconRefresh size={18} />Try again</Button>
            </div>
          ) : !selected ? (
            <div className="panel px-6 pb-12 pt-6 text-center">
              <Thermal shape="lifebuoy" className="mx-auto aspect-square w-full max-w-[240px]" />
              <h2 className="text-[28px] font-semibold">No markets open yet</h2>
              <p className="mx-auto mt-2 max-w-[48ch] text-[17px] text-muted-ink">
                No markets exist yet for program <span className="tabular break-all">{PROGRAM_ID.toBase58()}</span> on {CLUSTER}. They show up here as soon as one is created.
              </p>
            </div>
          ) : (
            <>
              <TabsContent value="cover" className="mt-0">
                <GetCover
                  now={now!}
                  views={views}
                  selected={selected}
                  side={side}
                  onSelect={setSelectedId}
                  onSide={setSide}
                  run={run}
                  predictMarket={predict.data?.accounts[selected.m.address.toBase58()] ?? null}
                  mirror={predict.data?.mirrors.find((x) => x.pulse === selected.m.address.toBase58()) ?? null}
                  onDone={() => setTab("mine")}
                />
              </TabsContent>
              <TabsContent value="mine" className="mt-0">
                <MyCover
                  now={now!}
                  views={views}
                  holdings={holdings.data}
                  connected={!!publicKey}
                  predictHoldings={predict.data?.holdings ?? []}
                  run={run}
                  onBrowse={() => setTab("cover")}
                />
              </TabsContent>
              <TabsContent value="earn" className="mt-0">
                <Earn
                  now={now!}
                  views={views}
                  selected={selected}
                  onSelect={setSelectedId}
                  run={run}
                  onPickNo={() => { setSide("no"); setTab("cover"); }}
                />
              </TabsContent>
            </>
          )}
        </Tabs>
        <p className="mt-10 text-sm leading-relaxed text-muted-ink">
          Live on Solana {CLUSTER}. These are prediction market event contracts, not insurance policies. You can lose what you pay.
        </p>
      </main>
    </>
  );
}

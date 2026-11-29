"use client";
import * as React from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, type PublicKey } from "@solana/web3.js";
import { fetchHoldings, fetchMarkets, fetchUsdc, type Holding, type Market } from "@/lib/chain";

interface Live<T> {
  data: T | null;
  error: string | null;
  refresh: () => Promise<void>;
}

/** Load once, poll, and let callers refresh after a transaction. */
function usePoll<T>(load: (() => Promise<T>) | null, ms: number, deps: React.DependencyList): Live<T> {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const loadRef = React.useRef(load);
  loadRef.current = load;

  const refresh = React.useCallback(async () => {
    const f = loadRef.current;
    if (!f) return;
    try {
      setData(await f());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  React.useEffect(() => {
    setData(null);
    if (!load) return;
    refresh();
    const id = setInterval(refresh, ms);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, refresh };
}

export function useMarkets(): Live<Market[]> {
  const { connection } = useConnection();
  return usePoll(() => fetchMarkets(connection), 15_000, [connection]);
}

export function useHoldings(owner: PublicKey | null): Live<Holding[]> {
  const { connection } = useConnection();
  return usePoll(owner ? () => fetchHoldings(connection, owner) : null, 15_000, [connection, owner?.toBase58()]);
}

export function useBalances(owner: PublicKey | null): Live<{ sol: number; usdc: number }> {
  const { connection } = useConnection();
  return usePoll(
    owner
      ? async () => {
          const [lamports, usdc] = await Promise.all([connection.getBalance(owner), fetchUsdc(connection, owner)]);
          return { sol: lamports / LAMPORTS_PER_SOL, usdc };
        }
      : null,
    20_000,
    [connection, owner?.toBase58()],
  );
}

const HERMES = "https://hermes.pyth.network";

/** Latest Pyth prices by feed id (hex, no 0x). */
export function usePythPrices(feeds: string[]): Record<string, number> {
  const key = [...new Set(feeds)].sort().join(",");
  const live = usePoll(
    key
      ? async () => {
          const q = key.split(",").map((f) => `ids[]=${f}`).join("&");
          const r = await fetch(`${HERMES}/v2/updates/price/latest?${q}&parsed=true`);
          if (!r.ok) throw new Error(`Pyth ${r.status}`);
          const body = await r.json();
          const out: Record<string, number> = {};
          for (const p of body.parsed ?? []) out[p.id.replace(/^0x/, "")] = Number(p.price.price) * 10 ** p.price.expo;
          return out;
        }
      : null,
    30_000,
    [key],
  );
  return live.data ?? {};
}

/** Ticks every `ms` so time-based labels stay current. */
export function useNow(ms = 30_000): number | null {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

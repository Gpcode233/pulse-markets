"use client";
import * as React from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, type PublicKey } from "@solana/web3.js";
import { fetchHoldings, fetchMarkets, fetchUsdc, type Holding, type Market } from "@/lib/chain";
import { fetchPushPrices } from "@/lib/pythPush";
import { discoverMirrors, fetchPredictHoldings } from "@/lib/predict";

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

/** Latest Pyth prices by feed id (hex, no 0x), read from Pyth's on-chain push feeds. */
export function usePythPrices(feeds: string[]): Record<string, number> {
  const { connection } = useConnection();
  const key = [...new Set(feeds)].sort().join(",");
  const live = usePoll(
    key
      ? async () => {
          const got = await fetchPushPrices(connection, key.split(","));
          return Object.fromEntries(Object.entries(got).map(([id, u]) => [id, u.price]));
        }
      : null,
    15_000,
    [connection, key],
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

/** PREDICT pm-AMM mirrors of the given Pulse markets, their accounts, and the owner's mirror positions. */
export function usePredict(markets: Market[] | null, owner: PublicKey | null) {
  const { connection } = useConnection();
  const key = (markets ?? []).map((m) => m.address.toBase58()).join(",");
  return usePoll(
    markets
      ? async () => {
          const { mirrors, accounts } = await discoverMirrors(connection, markets);
          const holdings = await fetchPredictHoldings(connection, owner, mirrors, accounts);
          return { mirrors, accounts, holdings };
        }
      : null,
    20_000,
    [connection, key, owner?.toBase58()],
  );
}

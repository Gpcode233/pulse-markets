"use client";
import * as React from "react";
import { ConnectionProvider, WalletProvider as SolanaWalletProvider } from "@solana/wallet-adapter-react";
import { WalletAdapterNetwork, type WalletError } from "@solana/wallet-adapter-base";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { RPC_URL } from "@/lib/chain";
import { WalletDialogs } from "@/components/wallet/WalletDialogs";

interface WalletUi {
  open: "connect" | "account" | null;
  setOpen: (v: "connect" | "account" | null) => void;
  error: string | null;
  setError: (e: string | null) => void;
}

const Ctx = React.createContext<WalletUi | null>(null);

export function useWalletUi() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useWalletUi outside WalletProvider");
  return c;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState<WalletUi["open"]>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Wallet Standard wallets (Backpack, Phantom, Solflare and others) are found automatically.
  const wallets = React.useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter({ network: WalletAdapterNetwork.Devnet })], []);
  const onError = React.useCallback((e: WalletError) => {
    const m = e.message || e.name;
    setError(/reject|cancel|closed/i.test(m) ? "You cancelled the request in your wallet." : m);
  }, []);
  const ui = React.useMemo(() => ({ open, setOpen, error, setError }), [open, error]);

  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      <SolanaWalletProvider wallets={wallets} autoConnect onError={onError}>
        <Ctx.Provider value={ui}>
          {children}
          <WalletDialogs />
        </Ctx.Provider>
      </SolanaWalletProvider>
    </ConnectionProvider>
  );
}

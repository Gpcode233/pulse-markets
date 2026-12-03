"use client";
import * as React from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import {
  IconAlertTriangle, IconArrowUpRight, IconCheck, IconChevronRight, IconCopy, IconExternalLink, IconLoader2, IconLogout,
  IconRefresh, IconWallet,
} from "@tabler/icons-react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useWalletUi } from "@/components/providers/WalletProvider";
import { CLUSTER, explorerAddress } from "@/lib/chain";
import { useBalances } from "@/lib/useChain";
import { cn, formatUsd } from "@/lib/utils";

const SUGGESTED = [
  { name: "Phantom", url: "https://phantom.com/download" },
  { name: "Solflare", url: "https://solflare.com/download" },
  { name: "Backpack", url: "https://backpack.app/download" },
];

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** A stable colour pair per address, so people recognise their own wallet. */
export function Avatar({ address, size = 36 }: { address: string; size?: number }) {
  let h = 0;
  for (const c of address) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full ring-2 ring-white"
      style={{ width: size, height: size, background: `radial-gradient(circle at 30% 25% in oklch, oklch(0.88 0.12 ${h}), oklch(0.55 0.2 ${(h + 60) % 360}) 70%)` }}
    />
  );
}

export function WalletDialogs() {
  const { open, setOpen } = useWalletUi();
  const { connected } = useWallet();
  // Close the picker once a wallet connects.
  React.useEffect(() => { if (connected && open === "connect") setOpen(null); }, [connected, open, setOpen]);
  return (
    <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
      <DialogContent className="max-h-[92dvh] w-[min(440px,94vw)] overflow-y-auto p-0">
        {open === "account" && connected ? <Account /> : <Connect />}
      </DialogContent>
    </Dialog>
  );
}

function Connect() {
  const { wallets, select, connecting, wallet } = useWallet();
  const { error, setError } = useWalletUi();
  const ready = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const names = new Set(ready.map((w) => w.adapter.name as string));
  const missing = SUGGESTED.filter((s) => !names.has(s.name));

  const pick = (name: WalletName) => {
    setError(null);
    select(name);
  };

  return (
    <div>
      <div className="border-b border-line bg-parchment px-6 pb-5 pt-7">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-meadow text-deep-forest"><IconWallet size={22} /></span>
        <DialogTitle className="mt-4">Connect a wallet</DialogTitle>
        <DialogDescription className="mt-1.5 text-[15px] leading-relaxed">
          Your wallet signs every trade. Pulse never holds your keys or your money.
        </DialogDescription>
      </div>

      <div className="grid gap-2 p-4">
        {ready.length > 0 && <p className="px-2 pb-1 text-xs font-medium uppercase tracking-[0.08em] text-lichen">On this device</p>}
        {ready.map((w) => {
          const busy = connecting && wallet?.adapter.name === w.adapter.name;
          return (
            <button
              key={w.adapter.name}
              onClick={() => pick(w.adapter.name)}
              disabled={connecting}
              className="press group flex items-center gap-3 rounded-[12px] border border-line bg-white px-3 py-3 text-left hover:border-ink/40 hover:bg-parchment disabled:opacity-60"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.adapter.icon} alt="" width={40} height={40} className="h-10 w-10 rounded-xl" />
              <span className="flex-1">
                <span className="block text-[16px] font-medium">{w.adapter.name}</span>
                <span className="block text-sm text-lichen">{busy ? "Check your wallet to approve" : "Detected"}</span>
              </span>
              {busy ? <IconLoader2 size={20} className="animate-spin text-lichen" /> : <IconChevronRight size={20} className="text-lichen transition-transform group-hover:translate-x-0.5" />}
            </button>
          );
        })}

        {missing.length > 0 && (
          <>
            <p className={cn("px-2 pb-1 text-xs font-medium uppercase tracking-[0.08em] text-lichen", ready.length > 0 && "pt-3")}>
              {ready.length ? "More wallets" : "Get a wallet to start"}
            </p>
            {missing.map((s) => (
              <a
                key={s.name}
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="press flex items-center gap-3 rounded-[12px] px-3 py-2.5 hover:bg-parchment"
              >
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-lavender font-medium text-iris">{s.name[0]}</span>
                <span className="flex-1 text-[16px] font-medium">{s.name}</span>
                <span className="inline-flex items-center gap-1 text-sm font-medium text-lichen">Install <IconArrowUpRight size={16} /></span>
              </a>
            ))}
          </>
        )}

        {error && (
          <p role="alert" className="mt-2 flex gap-2 rounded-[14px] bg-buttercream p-3 text-sm text-warn-ink">
            <IconAlertTriangle size={18} className="mt-px shrink-0" />{error}
          </p>
        )}
      </div>

      <p className="border-t border-line px-6 py-4 text-sm leading-relaxed text-lichen">
        Pulse runs on Solana <b className="text-ink">{CLUSTER}</b>. Set your wallet to {CLUSTER} so balances match.
      </p>
    </div>
  );
}

function Account() {
  const { publicKey, disconnect, wallet } = useWallet();
  const { connection } = useConnection();
  const { setOpen, setError } = useWalletUi();
  const address = publicKey!.toBase58();
  const bal = useBalances(publicKey);
  const [copied, setCopied] = React.useState(false);
  const [airdrop, setAirdrop] = React.useState<"idle" | "busy" | "done" | "fail">("idle");

  const copy = async () => {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const getSol = async () => {
    setAirdrop("busy");
    try {
      const sig = await connection.requestAirdrop(publicKey!, LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, "confirmed");
      setAirdrop("done");
      bal.refresh();
    } catch {
      setAirdrop("fail");
    }
  };

  const [faucet, setFaucet] = React.useState<"idle" | "busy" | "done" | "fail">("idle");
  const getUsdc = async () => {
    setFaucet("busy");
    try {
      const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: address }) });
      if (!r.ok) throw new Error(String(r.status));
      setFaucet("done");
      setTimeout(bal.refresh, 2500);
    } catch {
      setFaucet("fail");
    }
  };

  const lowSol = bal.data !== null && bal.data.sol < 0.01;
  const noUsdc = bal.data !== null && bal.data.usdc < 1;

  return (
    <div>
      <div className="bg-mint px-6 pb-6 pt-7 text-ink">
        <div className="flex items-center gap-3">
          <Avatar address={address} size={44} />
          <div className="min-w-0">
            <DialogTitle className="text-[22px]">{short(address)}</DialogTitle>
            <DialogDescription className="text-sm text-lichen">{wallet?.adapter.name} on {CLUSTER}</DialogDescription>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <button onClick={copy} className="press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-sm font-medium shadow-[var(--shadow-md)] hover:bg-parchment">
            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}{copied ? "Copied" : "Copy address"}
          </button>
          <a href={explorerAddress(address)} target="_blank" rel="noreferrer" className="press inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-sm font-medium shadow-[var(--shadow-md)] hover:bg-parchment">
            <IconExternalLink size={16} />Explorer
          </a>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2 p-4">
        <div className="rounded-[12px] bg-parchment p-4">
          <dt className="text-sm text-lichen">USDC</dt>
          <dd className="tabular mt-0.5 text-[22px] font-medium">{bal.data ? formatUsd(bal.data.usdc) : "…"}</dd>
        </div>
        <div className="rounded-[12px] bg-parchment p-4">
          <dt className="text-sm text-lichen">SOL for fees</dt>
          <dd className="tabular mt-0.5 text-[22px] font-medium">{bal.data ? bal.data.sol.toFixed(3) : "…"}</dd>
        </div>
      </dl>

      {bal.error && (
        <p className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-[14px] bg-buttercream p-3 text-sm text-warn-ink">
          Couldn’t load balances.
          <button onClick={bal.refresh} className="inline-flex items-center gap-1 font-medium"><IconRefresh size={15} />Retry</button>
        </p>
      )}

      {CLUSTER === "devnet" && (lowSol || noUsdc) && (
        <div className="mx-4 mb-2 grid gap-2 rounded-[12px] border border-line p-4">
          <p className="text-[15px] font-medium">Top up to start trading</p>
          {lowSol && (
            <button onClick={getSol} disabled={airdrop === "busy" || airdrop === "done"} className="press flex items-center justify-between rounded-[14px] bg-parchment px-3.5 py-3 text-left text-[15px] font-medium hover:bg-ink/8 disabled:opacity-70">
              {airdrop === "busy" ? "Requesting 1 SOL…" : airdrop === "done" ? "1 SOL received" : airdrop === "fail" ? "Faucet busy. Try again" : "Get 1 devnet SOL"}
              {airdrop === "busy" ? <IconLoader2 size={18} className="animate-spin" /> : airdrop === "done" ? <IconCheck size={18} /> : <IconChevronRight size={18} />}
            </button>
          )}
          {noUsdc && (
            <button onClick={getUsdc} disabled={faucet === "busy" || faucet === "done"} className="press flex items-center justify-between rounded-[14px] bg-parchment px-3.5 py-3 text-left text-[15px] font-medium hover:bg-ink/8 disabled:opacity-70">
              {faucet === "busy" ? "Requesting 1,000 test USDC…" : faucet === "done" ? "1,000 test USDC received" : faucet === "fail" ? "Faucet busy (once an hour). Try later" : "Get 1,000 test USDC"}
              {faucet === "busy" ? <IconLoader2 size={18} className="animate-spin" /> : faucet === "done" ? <IconCheck size={18} /> : <IconChevronRight size={18} />}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 border-t border-line p-4">
        <button onClick={() => { setError(null); disconnect().then(() => setOpen("connect")); }} className="press rounded-[12px] border-[1.5px] border-ink py-3 text-[15px] font-medium hover:border-ink/40">
          Switch wallet
        </button>
        <button onClick={() => { disconnect(); setOpen(null); }} className="press inline-flex items-center justify-center gap-1.5 rounded-[12px] bg-ink py-3 text-[15px] font-medium text-white hover:bg-deep-teal">
          <IconLogout size={17} />Disconnect
        </button>
      </div>
    </div>
  );
}

/** Nav button: connect when signed out, account summary when signed in. */
export function WalletButton({ className }: { className?: string }) {
  const { publicKey, connecting } = useWallet();
  const { setOpen } = useWalletUi();
  const bal = useBalances(publicKey);
  if (!publicKey) {
    return (
      <button onClick={() => setOpen("connect")} className={cn("press inline-flex h-[42px] items-center gap-2 rounded-[12px] bg-ink px-5 text-[15px] font-medium text-white hover:bg-deep-teal", className)}>
        {connecting ? <IconLoader2 size={18} className="animate-spin" /> : <IconWallet size={18} />}
        {connecting ? "Connecting" : "Connect wallet"}
      </button>
    );
  }
  const a = publicKey.toBase58();
  return (
    <button onClick={() => setOpen("account")} className={cn("press inline-flex h-[42px] items-center gap-2.5 rounded-[12px] border border-line bg-white pl-1.5 pr-4 text-[15px] font-medium hover:border-ink/40", className)} aria-label={`Wallet ${a}`}>
      <Avatar address={a} size={30} />
      <span className="tabular hidden sm:inline">{bal.data ? formatUsd(bal.data.usdc) : "…"}</span>
      <span className="tabular text-lichen">{short(a)}</span>
    </button>
  );
}

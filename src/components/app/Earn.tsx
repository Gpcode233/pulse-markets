"use client";
import * as React from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { IconLoader2 } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { IconCoins } from "@tabler/icons-react";
import { SLIPPAGE } from "@/components/app/GetCover";
import { tx, type Run } from "@/lib/chain";
import type { View } from "@/lib/markets";
import { addLiquidity, canTrade } from "@/lib/pmAmm";
import { cn, formatUsd } from "@/lib/utils";

interface Props {
  now: number;
  views: View[];
  selected: View;
  onSelect: (id: string) => void;
  run: Run;
  onPickNo: () => void;
}

export function Earn({ now, views, selected, onSelect, run, onPickNo }: Props) {
  const { publicKey } = useWallet();
  const [amount, setAmount] = React.useState("50");
  const [busy, setBusy] = React.useState(false);
  const value = Math.max(0, Number(amount) || 0);
  const pool = selected.m.pool;
  const r = addLiquidity(pool, value, now);
  const share = r ? r.lp / r.pool.lpShares : 0;
  const [backSide, back] = r && r.no > r.yes ? ["No", r.no] : ["Yes", r?.yes ?? 0];
  const fee = pool.feeBps / 100;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!r) return;
    setBusy(true);
    await run(`Added ${formatUsd(value)} to the pool`, () => tx.addLiquidity(publicKey!, selected.m, value, r.lp * (1 - SLIPPAGE)));
    setBusy(false);
  };

  return (
    <div className="grid items-stretch gap-6 lg:grid-cols-2">
      <div className="flex flex-col overflow-hidden rounded-[24px] bg-lavender text-iris">
        <div className="p-7 sm:p-10">
          <h2 className="text-[28px] font-medium leading-tight tracking-[-0.02em] sm:text-[34px]">Fund both sides, earn the fees</h2>
          <p className="mt-4 max-w-[44ch] text-[17px] leading-relaxed text-iris/80">Your money lets people trade Yes and No. Every trade in this market pays a {fee}% fee, shared by everyone who funds it.</p>
          <p className="mt-4 max-w-[44ch] text-[17px] leading-relaxed text-iris/80">
            Think it won’t happen? <button type="button" onClick={onPickNo} className="font-medium text-iris underline underline-offset-[0.25em]">Take No instead</button>
          </p>
        </div>
        <div aria-hidden className="relative mx-auto mb-10 mt-auto grid aspect-square w-[200px] place-items-center sm:w-[260px]">
          <span className="absolute inset-0 rounded-full bg-[#cbcbf5]/60" />
          <span className="absolute inset-[18%] rounded-full bg-[#cbcbf5]" />
          <span className="relative grid h-[34%] w-[34%] place-items-center rounded-full bg-white shadow-[var(--shadow-md)]"><IconCoins size={40} stroke={1.6} /></span>
        </div>
      </div>
      <form className="panel flex flex-col p-6 sm:p-9" onSubmit={submit}>
        <p className="font-medium">Which market?</p>
        <div role="group" aria-label="Choose a market" className="mb-6 mt-3 flex flex-wrap gap-2">
          {views.map((v) => {
            const on = v === selected;
            return (
              <button key={v.m.address.toBase58()} type="button" aria-pressed={on} onClick={() => onSelect(v.m.address.toBase58())} className={cn("press rounded-full border px-4 py-2.5 text-[15px] font-medium", on ? "border-ink bg-ink text-white" : "border-line hover:border-ink/40")}>{v.name}</button>
            );
          })}
        </div>
        <Label htmlFor="amount">How much USDC would you add?</Label>
        <div className="relative mt-3">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-lichen">$</span>
          <Input id="amount" type="number" inputMode="decimal" min={0.01} step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} className="tabular h-16 pl-9 text-2xl font-medium" />
        </div>
        <dl className="mt-6 grid gap-3 rounded-[12px] bg-parchment p-5">
          <div className="flex justify-between gap-4"><dt className="text-lichen">Pool size now</dt><dd className="tabular font-medium">{formatUsd(pool.collateral)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-lichen">Your share of the pool</dt><dd className="tabular font-medium">{(share * 100).toFixed(2)}%</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-lichen">{backSide} position you get back</dt><dd className="tabular font-medium">{formatUsd(back as number)}</dd></div>
        </dl>
        <p className="mt-3 text-sm text-lichen">The pool holds uneven amounts of Yes and No. What it can’t use comes back to you as a position.</p>
        <p className="my-6 text-[16px] leading-relaxed"><b>You can lose money.</b> When the market settles, the pool may be left holding the losing side. Fees may not make up for it.</p>
        <Button type="submit" variant="orange" size="lg" className="mt-auto h-14 w-full text-[17px]" disabled={!r || busy}>
          {busy ? <><IconLoader2 size={20} className="animate-spin" />Confirm in your wallet</> : !canTrade(pool, now) ? "Trading has closed" : publicKey ? `Add ${formatUsd(value)}` : "Connect wallet to add"}
        </Button>
      </form>
    </div>
  );
}

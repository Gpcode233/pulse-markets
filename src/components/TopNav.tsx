"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconArrowRight, IconX } from "@tabler/icons-react";
import { WalletButton } from "@/components/wallet/WalletDialogs";
import { CLUSTER } from "@/lib/chain";

/** Four overlapping petals: four kinds of risk, one pulse in the middle. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 64 64" className="shrink-0">
      <g style={{ mixBlendMode: "multiply" }}>
        <ellipse cx="32" cy="18" rx="11" ry="16" fill="#3fc7d6" />
        <ellipse cx="46" cy="32" rx="16" ry="11" fill="#9ad84a" />
        <ellipse cx="32" cy="46" rx="11" ry="16" fill="#b28ae6" />
        <ellipse cx="18" cy="32" rx="16" ry="11" fill="#f3c23c" />
      </g>
      <circle cx="32" cy="32" r="5" fill="#001f1f" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 text-[22px] font-medium tracking-[-0.03em] text-ink">
      <Mark />Pulse
    </span>
  );
}

const LINKS = [
  ["/#platform", "Platform"],
  ["/#markets", "Markets"],
  ["/#how", "How it works"],
  ["/#questions", "Questions"],
];

function Announcement() {
  const [open, setOpen] = React.useState(true);
  React.useEffect(() => {
    try { if (localStorage.getItem("pulse:ann") === "x") setOpen(false); } catch {}
  }, []);
  if (!open) return null;
  return (
    <div className="relative bg-meadow text-[13px] text-ink sm:text-[14px]">
      <div className="mx-auto flex min-h-[34px] max-w-[1240px] items-center justify-center gap-3 px-10 py-1.5 text-center">
        <span className="font-medium">Every market now trades on PREDICT pm-AMM too</span>
        <span aria-hidden className="hidden h-4 w-px bg-ink/20 sm:block" />
        <Link href="/app" className="hidden items-center gap-1 font-medium text-deep-forest underline-offset-[0.25em] hover:underline sm:inline-flex">
          Try it <IconArrowRight size={14} />
        </Link>
      </div>
      <button
        aria-label="Dismiss"
        onClick={() => { setOpen(false); try { localStorage.setItem("pulse:ann", "x"); } catch {} }}
        className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-ink/60 hover:bg-ink/5 hover:text-ink"
      >
        <IconX size={16} />
      </button>
    </div>
  );
}

export function TopNav() {
  const inApp = usePathname().startsWith("/app");
  return (
    <>
      {!inApp && <Announcement />}
      <header className="sticky top-0 z-40 border-b border-line bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[64px] max-w-[1240px] items-center justify-between gap-4 px-5">
          <Link href="/" aria-label="Pulse home"><Logo /></Link>
          {!inApp && (
            <nav aria-label="Main" className="hidden gap-8 text-[15px] font-medium text-slate lg:flex">
              {LINKS.map(([href, label]) => (
                <a key={href} href={href} className="hover:text-ink">{label}</a>
              ))}
            </nav>
          )}
          {inApp ? (
            <div className="flex items-center gap-3">
              <span className="hidden items-center gap-1.5 rounded-full bg-meadow px-3 py-1.5 text-sm font-medium capitalize text-deep-forest sm:inline-flex">
                <span aria-hidden className="h-2 w-2 rounded-full bg-deep-forest" />{CLUSTER}
              </span>
              <WalletButton />
            </div>
          ) : (
            <div className="flex items-center gap-5">
              <a href="#how" className="hidden text-[15px] font-medium text-slate hover:text-ink sm:block lg:hidden">How it works</a>
              <Link href="/app" className="btn-ink press !px-4 !py-2.5 !text-[15px]">Open app</Link>
            </div>
          )}
        </div>
      </header>
    </>
  );
}

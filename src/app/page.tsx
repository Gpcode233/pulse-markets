import Link from "next/link";
import { IconArrowRight, IconChartDots3, IconCoins, IconPlus, IconScale, IconSwitchHorizontal, IconTargetArrow } from "@tabler/icons-react";
import { Logo, Mark, TopNav } from "@/components/TopNav";
import { BentoMarkets, BentoOracle, BentoPayout, BentoPool, BentoVenue, HeroDevice, LiveProvider, MarketGrid } from "@/components/LiveMarkets";
import { cn } from "@/lib/utils";

const REPO = "https://github.com/Gpcode233/pulse-markets";

const STACK = ["Solana", "Pyth Network", "PREDICT pm-AMM", "Anchor", "Phantom", "Solflare"];

const STEPS = [
  ["Pick a market", "A price drop, an outage or a fee spike. Every market has one clear rule."],
  ["Pick a side and a payout", "Yes if you think it happens, No if you don’t. You see the full price before you agree."],
  ["Get paid if you’re right", "When the market ends, the winning side claims the amount it chose. The losing side paid for it."],
];

/** Design facts, each one checkable on-chain. No invented social proof. */
const FACTS = [
  ["$1", "locked for every $1 of payout", "Each trade is fully backed before it goes through, so a winning claim never waits on anyone."],
  ["1%", "fee to the people funding it", "Pool funders earn on every trade in the market they back. Mirrors on PREDICT charge its own 2%."],
  ["72h", "from open to result", "Markets run two to three days. Short enough to cover a known event, not a vague future."],
  ["0", "keys Pulse ever holds", "Your wallet signs every trade. Positions are tokens in your wallet, not entries in our database."],
];

const FAQ = [
  ["What am I actually buying?", "A contract with a fixed payout. If your side is right, you can claim the payout. If it’s wrong, the contract ends and you don’t get your payment back."],
  ["Who is on the other side?", "Someone who thinks the opposite, or the people funding the market. Every $1 payout is set aside in full before a trade goes through."],
  ["Is this insurance?", "No. It can help you prepare for a loss, but Pulse is a prediction market and these are event contracts. You don’t need to prove a loss, and the protections that come with a regulated insurance policy don’t apply."],
  ["Why does the price change?", "People trading both sides set it. When more people buy Yes, Yes costs more and No costs less. The price you see is for the amount you picked."],
  ["What is the PREDICT option?", "Every Pulse market has a twin on PREDICT’s shared pm-AMM pool. You can trade either one. Pulse resolves both from the same Pyth price or reporter result."],
  ["Is it live?", "Pulse runs on Solana devnet with test USDC. Prices, pools and payouts are all on-chain, but devnet money has no value."],
];

function SectionHead({ pill, title, children, id }: { pill: string; title: string; children?: React.ReactNode; id?: string }) {
  return (
    <div id={id} className="grid items-end gap-5 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
      <div>
        <span className="pill">{pill}<span aria-hidden className="pill-arrow"><IconArrowRight size={14} /></span></span>
        <h2 className="display-2 mt-5 max-w-[18ch]">{title}</h2>
      </div>
      {children && <div className="text-[18px] leading-[1.4] text-ink/80 lg:pb-1">{children}</div>}
    </div>
  );
}

type Tone = "mint" | "lime" | "lavender" | "blush" | "buttercream";
const TONE: Record<Tone, { bg: string; ink: string; soft: string }> = {
  mint: { bg: "bg-mint", ink: "text-deep-teal", soft: "text-deep-teal/75" },
  lime: { bg: "bg-lime", ink: "text-olive", soft: "text-olive/80" },
  lavender: { bg: "bg-lavender", ink: "text-iris", soft: "text-iris/80" },
  blush: { bg: "bg-blush", ink: "text-plum", soft: "text-plum/80" },
  buttercream: { bg: "bg-buttercream", ink: "text-warn-ink", soft: "text-warn-ink/80" },
};

function BentoCard({ tone, icon: Icon, title, lead, rest, href, className, children }: {
  tone: Tone; icon: typeof IconCoins; title: string; lead: string; rest: string; href: string; className?: string; children: React.ReactNode;
}) {
  const t = TONE[tone];
  return (
    <div className={cn("group relative flex flex-col overflow-hidden rounded-[24px] p-6 sm:p-7", t.bg, className)}>
      <Link href={href} className="flex items-start justify-between gap-4">
        <span className={cn("flex items-center gap-2.5 text-[22px] font-medium tracking-[-0.02em]", t.ink)}>
          <Icon size={24} stroke={1.7} />{title}
        </span>
        <span className={cn("arrow-dot bg-white/70", t.ink)}><IconArrowRight size={16} /></span>
      </Link>
      <span className={cn("mt-2 block max-w-[46ch] text-[17px] leading-snug", t.soft)}>
        <span className={cn("font-medium", t.ink)}>{lead}</span> {rest}
      </span>
      <span className="mt-6 block grow" />
      <div className="transition-transform duration-300 ease-out group-hover:-translate-y-1">{children}</div>
    </div>
  );
}

export default function LandingPage() {
  return (
    <LiveProvider>
      <TopNav />
      <main className="pb-6">
        {/* Hero: words left, live product in a halo frame right. */}
        <section className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-14 pt-12 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-14 lg:pb-20">
          <div>
            <h1 className="display-1 max-w-[12ch]">Cover your crypto before things heat up.</h1>
            <p className="mt-6 max-w-[31rem] text-[19px] leading-[1.4] text-ink/80">
              Pick a risk. Take Yes if you think it happens, No if you don’t. If you’re right, claim the payout you chose. Markets last two to three days.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/app" className="btn-ink press">Get covered</Link>
              <a href="#how" className="btn-soft press">How it works</a>
            </div>
          </div>
          <div className="halo grain relative isolate rounded-[32px] p-5 sm:p-10">
            <HeroDevice />
          </div>
        </section>

        {/* Built-with strip, in place of a logo wall. */}
        <section aria-label="Built with" className="mx-auto max-w-[1240px] px-5">
          <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-3 border-y border-line py-7 text-[19px] font-medium tracking-[-0.02em] text-mist sm:justify-between">
            {STACK.map((s) => <li key={s}>{s}</li>)}
          </ul>
        </section>

        {/* Bento: one pastel tray per part of the product. */}
        <section className="mx-auto max-w-[1240px] px-5 pt-20 sm:pt-28">
          <SectionHead id="platform" pill="Platform overview" title="Short-term cover, start to finish">
            <p>Pulse prices the risk, holds the money, reads the result and pays the winner. Every step happens in the open on Solana, and every one of them is in your wallet’s hands.</p>
          </SectionHead>

          <div className="mt-12 grid gap-4 sm:gap-5 md:grid-cols-2 lg:grid-cols-3">
            <BentoCard tone="mint" icon={IconChartDots3} title="Markets" lead="Hedge the next 72 hours." rest="Price drops, validator outages and gas spikes, each with one plain rule." href="/app" className="md:col-span-2">
              <div className="md:-mb-12 md:ml-6 lg:-mr-2"><BentoMarkets /></div>
            </BentoCard>
            <BentoCard tone="lime" icon={IconTargetArrow} title="Pick your payout" lead="Name the amount." rest="See exactly what it costs before you agree." href="/app">
              <BentoPayout />
            </BentoCard>
            <BentoCard tone="lavender" icon={IconCoins} title="Earn" lead="Take the other side." rest="Fund both sides of a market and earn a fee on every trade." href="/app?tab=earn">
              <BentoPool />
            </BentoCard>
            <BentoCard tone="blush" icon={IconScale} title="Settlement" lead="No one to argue with." rest="Price markets settle from Pyth; event markets from a bonded reporter with a dispute window." href="/app">
              <BentoOracle />
            </BentoCard>
            <BentoCard tone="buttercream" icon={IconSwitchHorizontal} title="PREDICT pm-AMM" lead="Two pools, one result." rest="Every market is mirrored on PREDICT’s shared pm-AMM." href="/app">
              <BentoVenue />
            </BentoCard>
          </div>
        </section>

        <section className="mx-auto max-w-[1240px] px-5 pt-20 sm:pt-28">
          <SectionHead id="markets" pill="Live markets" title="What do you want covered?">
            <p>Prices come straight from the on-chain pool and update as people trade. Tap a market to pick a side.</p>
          </SectionHead>
          <MarketGrid />
        </section>

        <section className="mx-auto max-w-[1240px] px-5 pt-20 sm:pt-28">
          <SectionHead id="how" pill="How it works" title="Three steps. No paperwork." />
          <ol className="mt-12 grid gap-4 sm:gap-5 md:grid-cols-3">
            {STEPS.map(([title, text], i) => (
              <li key={title} className="panel flex flex-col p-7">
                <span aria-hidden className="tabular inline-grid h-11 w-11 place-items-center rounded-full bg-meadow text-[17px] font-medium text-deep-forest">{i + 1}</span>
                <h3 className="mt-10 text-[22px] leading-tight">{title}</h3>
                <p className="mt-2 text-[16px] leading-snug text-lichen">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="pt-20 sm:pt-28">
          <div className="mx-auto max-w-[1240px] px-5">
            <SectionHead pill="By design" title="Numbers you can check on-chain" />
          </div>
          <ul className="mx-auto mt-12 flex max-w-[1240px] snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-4 sm:gap-5 lg:grid lg:grid-cols-4 lg:overflow-visible">
            {FACTS.map(([stat, label, text]) => (
              <li key={label} className="flex w-[78vw] max-w-[320px] shrink-0 snap-start flex-col rounded-[24px] bg-buttercream p-7 text-warn-ink lg:w-auto lg:max-w-none">
                <p className="tabular text-[47px] font-medium leading-none tracking-[-0.024em]">{stat}</p>
                <p className="mt-2 text-[15px] font-medium">{label}</p>
                <p className="mt-8 text-[15px] leading-snug text-warn-ink/80">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="px-3 pt-20 sm:pt-28">
          <div className="iris-band grain relative isolate overflow-hidden rounded-[32px] px-6 py-16 text-center text-white sm:py-20">
            <span className="pill !bg-white/90 !text-iris">Open source<span aria-hidden className="pill-arrow !bg-iris/10"><IconArrowRight size={14} /></span></span>
            <h2 className="display-2 mx-auto mt-5 max-w-[20ch]">Built on open Solana rails</h2>
            <p className="mx-auto mt-4 max-w-[48ch] text-[18px] leading-[1.4] text-white/85">An Anchor program with a pm-AMM pool, Pyth prices read on-chain, and a mirror on PREDICT. All of it is public.</p>
            <ul className="mx-auto mt-10 flex max-w-[760px] flex-wrap justify-center gap-3">
              {STACK.map((s) => (
                <li key={s} className="grid h-[72px] min-w-[72px] place-items-center rounded-[16px] bg-white/95 px-4 text-[14px] font-medium text-ink shadow-[var(--shadow-xl-2)]">{s}</li>
              ))}
            </ul>
            <a href={REPO} target="_blank" rel="noreferrer" className="press mt-10 inline-flex items-center gap-2 rounded-[12px] bg-white px-5 py-3 text-[15px] font-medium text-ink hover:bg-parchment">Read the code <IconArrowRight size={16} /></a>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1240px] gap-8 px-5 pt-20 sm:pt-28 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
          <div id="questions">
            <span className="pill">Questions<span aria-hidden className="pill-arrow"><IconArrowRight size={14} /></span></span>
            <h2 className="display-2 mt-5">Good questions</h2>
          </div>
          <div className="panel px-6 sm:px-8">
            {FAQ.map(([q, a], i) => (
              <details key={q} className={cn("group", i > 0 && "border-t border-line")}>
                <summary className="flex list-none items-center justify-between gap-6 py-5 text-[18px] font-medium sm:text-[19px]">
                  {q}<span className="arrow-dot shrink-0"><IconPlus size={16} className="transition-transform duration-200 group-open:rotate-45" /></span>
                </summary>
                <p className="max-w-[60ch] pb-6 text-[16px] leading-[1.45] text-lichen">{a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="px-3 pt-20 sm:pt-28">
          <div className="halo grain relative isolate rounded-[32px] px-4 py-16 sm:py-24">
            <div className="relative mx-auto max-w-[820px] rounded-[24px] bg-white px-6 py-12 text-center shadow-[var(--shadow-xl-2)] sm:px-12 sm:py-16">
              <Mark size={44} />
              <h2 className="display-2 mt-5">Sleep through the dip.</h2>
              <p className="mt-3 text-[18px] text-lichen">Set it up in a minute with a devnet wallet and free test USDC.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href="/app" className="btn-ink press">Get covered</Link>
                <Link href="/app?tab=earn" className="btn-soft press">Fund a market</Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-[1240px] px-5 pt-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-3 max-w-[34ch] text-[14px] leading-snug text-lichen">Short-term cover for your crypto, as prediction market event contracts on Solana.</p>
          </div>
          {[
            ["Product", [["/app", "Markets"], ["/app?tab=earn", "Earn"], ["/#how", "How it works"]]],
            ["Learn", [["/#questions", "Questions"], [REPO, "Source code"], [`${REPO}#readme`, "Docs"]]],
            ["Network", [["https://solana.com", "Solana devnet"], ["https://pyth.network", "Pyth prices"], ["https://predict-pm-amm.dev", "PREDICT pm-AMM"]]],
          ].map(([head, links]) => (
            <div key={head as string}>
              <p className="eyebrow text-slate">{head as string}</p>
              <ul className="mt-4 grid gap-2.5 text-[14px] font-medium">
                {(links as string[][]).map(([h, l]) => <li key={l}><a href={h} className="hover:underline underline-offset-[0.25em]">{l}</a></li>)}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-14 border-t border-line py-8 text-[13px] leading-relaxed text-lichen">
          Pulse runs on Solana devnet. These are prediction market event contracts, not insurance policies. You can lose what you pay.
        </p>
      </footer>
    </LiveProvider>
  );
}

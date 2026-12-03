/**
 * Plain-language wording for on-chain markets. Every number comes from the market
 * account; the market id ("kind:subject") picks the sentence it goes in.
 */
import type { Market } from "@/lib/chain";
import { price, type Pool, type Side } from "@/lib/pmAmm";
/** Market family; picks the pastel tray and icon. */
export type Kind = "coin" | "servers" | "flame" | "lifebuoy";

/** Pyth feed ids (hex) for the assets Pulse knows by name. */
export const FEEDS: Record<string, string> = {
  ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d: "SOL",
  e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43: "BTC",
  ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace: "ETH",
};
export const FEED_BY_SYMBOL = Object.fromEntries(Object.entries(FEEDS).map(([id, s]) => [s, id]));

const SUBJECTS: Record<string, string> = {
  jito: "Jito", marinade: "Marinade", "jito-mnde": "Jito or Marinade", jupiter: "Jupiter", kamino: "Kamino",
  eth: "Ethereum", ethereum: "Ethereum", base: "Base", arb: "Arbitrum",
};

export interface View {
  m: Market;
  name: string;
  question: string;
  rule: Record<Side, string>;
  /** What the measured value is right now, if Pulse can see it. */
  now: string;
  shape: Kind;
}

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 10 ? 4 : 2 });
const plain = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });
const title = (s: string) => SUBJECTS[s] ?? s.split(/[-_]/).map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");

export function describe(m: Market, live: Record<string, number>): View {
  const [kind, subject = ""] = m.slug.split(":");
  const below = m.comparator === "atOrBelow";
  const at = below ? "at or below" : "at or above";
  const not = below ? "above" : "below";

  if (m.settlement === "pyth") {
    const sym = FEEDS[m.oracle] ?? "the asset";
    const t = usd(m.threshold);
    const spot = live[m.oracle];
    return {
      m,
      name: `${sym} price ${below ? "drop" : "jump"}`,
      question: `Will ${sym} be ${at} ${t}?`,
      rule: {
        yes: `Pays if the Pyth ${sym}/USD price is ${at} ${t} at the end.`,
        no: `Pays if the Pyth ${sym}/USD price is ${not} ${t} at the end.`,
      },
      now: spot ? `${sym} is at ${usd(spot)}` : `${sym} price from Pyth`,
      shape: "coin",
    };
  }

  const reporter = `${m.oracle.slice(0, 4)}…${m.oracle.slice(-4)}`;
  const t = plain(m.threshold);
  if (kind === "outage") {
    const who = title(subject || "the protocol");
    return {
      m,
      name: `${who} outage`,
      question: `Will ${who} stop for ${t} minutes or more?`,
      rule: {
        yes: `Pays if ${who} stops for ${t} minutes or more before the end.`,
        no: `Pays if ${who} never stops for ${t} minutes before the end.`,
      },
      now: `Reported by ${reporter}`,
      shape: "servers",
    };
  }
  if (kind === "gas") {
    const chain = title(subject || "eth");
    return {
      m,
      name: `${chain} gas spike`,
      question: `Will ${chain} gas be ${at} ${t} gwei?`,
      rule: {
        yes: `Pays if the typical ${chain} gas fee is ${at} ${t} gwei at the end.`,
        no: `Pays if the typical ${chain} gas fee is ${not} ${t} gwei at the end.`,
      },
      now: `Reported by ${reporter}`,
      shape: "flame",
    };
  }
  return {
    m,
    name: title(kind || "Market"),
    question: `Will the ${title(kind || "reading")} be ${at} ${t}?`,
    rule: { yes: `Pays if the reported value is ${at} ${t}.`, no: `Pays if the reported value is ${not} ${t}.` },
    now: `Reported by ${reporter}`,
    shape: "lifebuoy",
  };
}

export const SIDE_LABEL: Record<Side, string> = { yes: "Yes, it happens", no: "No, it doesn’t" };

export const cents = (p: Pool, side: Side) => `${Math.round(price(p, side) * 100)}¢`;

const H = 3_600_000;

/** "2 days, 23 hours": no ticking seconds, nobody needs the stress. */
export function friendlyTime(ms: number): string {
  const hours = Math.floor(ms / H);
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (days) return h ? `${plural(days, "day")}, ${plural(h, "hour")}` : plural(days, "day");
  if (hours) return plural(hours, "hour");
  return "Less than an hour";
}

export function endsOn(ts: number): string {
  return new Date(ts).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function statusLine(v: View, now: number): string {
  const p = v.m.pool;
  switch (v.m.status) {
    case "yes": return "Settled: it happened. Yes won.";
    case "no": return "Settled: it didn’t happen. No won.";
    case "void": return "Cancelled. Both sides redeem at the opening price.";
    case "proposed": return `Result reported (${plain(v.m.reading ?? 0)}). Final after the dispute window.`;
  }
  if (now >= p.expiryTs) return "Ended. Waiting for the result.";
  if (now >= p.closeTs) return "Trading closed. Result soon.";
  return `Ends in ${friendlyTime(p.expiryTs - now).toLowerCase()}.`;
}

export function heatLabel(probability: number): string {
  if (probability < 0.1) return "Very low";
  if (probability < 0.2) return "Low";
  if (probability < 0.4) return "Moderate";
  if (probability < 0.6) return "Even";
  if (probability < 0.8) return "High";
  return "Very high";
}

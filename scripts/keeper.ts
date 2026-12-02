/**
 * One keeper pass, safe to run on a schedule (e.g. every 15 minutes):
 *   1. settle / finalize / void whatever is due, and resolve PREDICT mirrors (settle.ts)
 *   2. re-open any market kind (price, outage, gas) that has no live market left
 *   3. open PREDICT mirrors for new markets (predict-markets.ts)
 *
 *   pnpm tsx scripts/keeper.ts --deposit 100 --hours 72 --reporter <pubkey>
 *
 * Env: ANCHOR_WALLET (keeper/creator key), PYTH_API_KEY (to settle Pyth markets).
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { USDC_MINT, fetchMarkets } from "../src/lib/chain";
import { conn, flags, loadKeypair } from "./common";

const f = flags();
const deposit = f.deposit ?? "100";
const hours = f.hours ?? "72";
/** Re-open a kind once its newest market closes within this many hours. */
const refresh = Number(f["refresh-hours"] ?? 6);
const KINDS = ["price", "outage", "gas"] as const;

const tsx = (script: string, args: string[] = []) => {
  console.log(`\n$ ${script} ${args.join(" ")}`);
  execFileSync(process.execPath, [require.resolve("tsx/cli"), path.join(__dirname, script), ...args], { stdio: "inherit", env: process.env });
};

async function main() {
  const me = loadKeypair().publicKey;
  try {
    tsx("settle.ts");
  } catch {
    console.error("settle pass failed; continuing");
  }

  const live = (await fetchMarkets(conn)).filter(
    (m) => m.creator.equals(me) && m.mint.equals(USDC_MINT) && m.status === "active" && m.pool.closeTs - Date.now() > refresh * 3_600_000,
  );
  const missing = KINDS.filter((k) => !live.some((m) => m.slug.startsWith(`${k}:`)));
  if (missing.length) {
    const args = ["--only", missing.join(","), "--deposit", deposit, "--hours", hours];
    if (f.reporter) args.push("--reporter", f.reporter);
    tsx("create-markets.ts", args);
  } else {
    console.log("\nEvery market kind has a live market.");
  }

  tsx("predict-markets.ts", ["--deposit", f["predict-deposit"] ?? deposit]);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

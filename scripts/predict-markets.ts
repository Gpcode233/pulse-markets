/**
 * Opens a PREDICT pm-AMM mirror for every live Pulse market that doesn't have one yet,
 * and records it in src/data/predict-markets.json (the app reads that file).
 *
 *   pnpm tsx scripts/predict-markets.ts --deposit 100
 *
 * The keeper wallet becomes each mirror's resolution authority; scripts/settle.ts
 * resolves mirrors from Pulse's own settlement.
 */
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { USDC_MINT, fetchMarkets } from "../src/lib/chain";
import { price } from "../src/lib/pmAmm";
import { MIRRORS, PREDICT_PROGRAM_ID, discoverMirrors, mirrorName, type Mirror } from "../src/lib/predict";
import { anchorWallet, conn, flags, loadKeypair } from "./common";

const FILE = path.join(__dirname, "../src/data/predict-markets.json");
const f = flags();
const deposit = Number(f.deposit ?? 100);
const kp = loadKeypair();
const provider = new AnchorProvider(conn, anchorWallet(kp) as never, { commitment: "confirmed" });
const client = PmAmmClient.fromProvider(provider, PREDICT_PROGRAM_ID, USDC_MINT);

async function main() {
  const now = Date.now();
  const out: Mirror[] = [...MIRRORS];
  const live = (await fetchMarkets(conn)).filter(
    (m) => m.creator.equals(kp.publicKey) && m.mint.equals(USDC_MINT) && m.status === "active" && m.pool.closeTs - now > 15 * 60_000,
  );
  const { mirrors } = await discoverMirrors(conn, live);
  console.log(`Keeper ${kp.publicKey.toBase58()}: ${live.length} live Pulse markets, ${mirrors.length} already mirrored`);
  for (const m of live) {
    if (mirrors.some((x) => x.pulse === m.address.toBase58())) continue;
    const name = mirrorName(m);
    const yes = price(m.pool, "yes");
    const r = await client.send.createMarket({
      name,
      durationSecs: Math.floor((m.pool.expiryTs - Date.now()) / 1000),
      initialPriceBps: Math.max(100, Math.min(9900, Math.round(yes * 10_000))),
      depositUsdc: deposit,
    });
    out.push({ pulse: m.address.toBase58(), predict: r.marketPda, slug: m.slug, name });
    fs.writeFileSync(FILE, JSON.stringify(out, null, 2) + "\n");
    console.log(`✓ ${name}\n  PREDICT ${r.marketPda}  https://explorer.solana.com/tx/${r.signature}?cluster=devnet`);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

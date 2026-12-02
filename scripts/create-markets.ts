/**
 * Opens the three Pulse markets on the configured cluster, seeded with live data.
 *
 *   pnpm tsx scripts/create-markets.ts --deposit 20 --hours 72
 *
 * Flags (all optional):
 *   --only price,outage,gas   which markets to open
 *   --deposit 20              USDC seeded into each pool (min 10)
 *   --hours 72                market length; trading closes 15 minutes before the end
 *   --fee 100                 trading fee in basis points
 *   --drop 10                 SOL threshold, in % below the live Pyth price
 *   --vol 0.6                 yearly SOL volatility used for the opening price
 *   --protocol jito           outage subject (slug, max 4 chars after "outage:")
 *   --minutes 60              outage length that counts
 *   --outage-chance 0.05      opening chance of an outage
 *   --gwei N                  gas threshold; defaults to 3x the live Ethereum gas price
 *   --gas-chance 0.1          opening chance of the gas spike
 *   --reporter <pubkey>       reporter for outage and gas; a new key is saved to target/ if left out
 */
import fs from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { USDC_MINT, createMarket, explorerAddress, fetchUsdc, send, type NewMarket } from "../src/lib/chain";
import { FEED_BY_SYMBOL } from "../src/lib/markets";
import { normCdf, normInv } from "../src/lib/pmAmm";
import { fetchPushPrices } from "../src/lib/pythPush";
import { HERMES, conn, hermesHeaders, flags, loadKeypair, saveKeypair, signer } from "./common";

const f = flags();
const creator = loadKeypair();
const only = (f.only ?? "price,outage,gas").split(",");
const deposit = Number(f.deposit ?? 20);
const hours = Number(f.hours ?? 72);
const fee = Number(f.fee ?? 100);
const now = Math.floor(Date.now() / 1000);
const expiry = now + Math.round(hours * 3600);
const close = expiry - 15 * 60;
const clamp = (p: number) => Math.min(0.97, Math.max(0.03, p));

function reporterKey(): PublicKey {
  if (f.reporter) return new PublicKey(f.reporter);
  const file = "target/reporter-keypair.json";
  if (!fs.existsSync(file)) saveKeypair(file, Keypair.generate());
  const kp = loadKeypair(file);
  console.log(`Reporter key: ${kp.publicKey.toBase58()} (saved in ${file})`);
  return kp.publicKey;
}

async function solMarket(): Promise<NewMarket> {
  const feed = FEED_BY_SYMBOL.SOL;
  let spot = Number(f.spot);
  if (!spot) {
    const u = (await fetchPushPrices(conn, [feed]))[feed];
    if (u) spot = u.price;
    else {
      const r = await fetch(`${HERMES}/v2/updates/price/latest?ids[]=${feed}&parsed=true`, { headers: hermesHeaders });
      const p = (await r.json()).parsed[0].price;
      spot = Number(p.price) * 10 ** p.expo;
    }
  }
  const strike = Math.round(spot * (1 - Number(f.drop ?? 10) / 100) * 100) / 100;
  const sigma = Number(f.vol ?? 0.6) * Math.sqrt(hours / (365 * 24));
  // Chance of ending at or below the strike under a lognormal move.
  const chance = clamp(normCdf(Math.log(strike / spot) / sigma));
  console.log(`SOL ${spot.toFixed(2)} → threshold ${strike}, opening Yes ${(chance * 100).toFixed(1)}%`);
  return {
    slug: "price:sol", settlement: "pyth", oracle: Buffer.from(feed, "hex"), comparator: "atOrBelow",
    threshold: BigInt(Math.round(strike * 100)), thresholdExpo: -2, closeTs: close, expiryTs: expiry,
    disputeSecs: 0, feeBps: fee, openPrice: chance, deposit,
  };
}

function outageMarket(reporter: PublicKey): NewMarket {
  const subject = (f.protocol ?? "jito").slice(0, 4);
  return {
    slug: `outage:${subject}`, settlement: "reporter", oracle: reporter.toBytes(), comparator: "atOrAbove",
    threshold: BigInt(Number(f.minutes ?? 60)), thresholdExpo: 0, closeTs: close, expiryTs: expiry,
    disputeSecs: 3600, feeBps: fee, openPrice: clamp(Number(f["outage-chance"] ?? 0.05)), deposit,
  };
}

async function gasMarket(reporter: PublicKey): Promise<NewMarket> {
  let gwei = Number(f.gwei);
  if (!gwei) {
    const r = await fetch("https://ethereum-rpc.publicnode.com", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_gasPrice", params: [] }),
    });
    const live = Number(BigInt((await r.json()).result)) / 1e9;
    gwei = Math.max(5, Math.ceil(live * 3));
    console.log(`Ethereum gas ${live.toFixed(2)} gwei → threshold ${gwei} gwei`);
  }
  return {
    slug: "gas:eth", settlement: "reporter", oracle: reporter.toBytes(), comparator: "atOrAbove",
    threshold: BigInt(gwei), thresholdExpo: 0, closeTs: close, expiryTs: expiry,
    disputeSecs: 3600, feeBps: fee, openPrice: clamp(Number(f["gas-chance"] ?? 0.1)), deposit,
  };
}

async function main() {
  console.log(`Creator ${creator.publicKey.toBase58()}, mint ${USDC_MINT.toBase58()}`);
  const usdc = await fetchUsdc(conn, creator.publicKey);
  const need = deposit * only.length;
  if (usdc < need) throw new Error(`Creator holds ${usdc} USDC but needs ${need}. Get devnet USDC at https://faucet.circle.com/`);

  const reporter = only.some((o) => o !== "price") ? reporterKey() : null;
  if (reporter?.equals(creator.publicKey)) throw new Error("Reporter must differ from the creator");
  const plans: NewMarket[] = [];
  if (only.includes("price")) plans.push(await solMarket());
  if (only.includes("outage")) plans.push(outageMarket(reporter!));
  if (only.includes("gas")) plans.push(await gasMarket(reporter!));

  for (const p of plans) {
    const { market, ix } = createMarket(creator.publicKey, USDC_MINT, p, normInv(p.openPrice));
    const sig = await send(conn, creator.publicKey, signer(creator), [ix]);
    console.log(`✓ ${p.slug} ${market.toBase58()}  ${explorerAddress(market.toBase58())}  tx ${sig}`);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

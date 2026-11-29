/**
 * Reporter and creator actions for reporter-settled markets.
 *
 *   pnpm tsx scripts/report.ts --market <address> --reading 75 [--key target/reporter-keypair.json]
 *   pnpm tsx scripts/report.ts --market <address> --dispute      (creator, inside the dispute window)
 *
 * The reading uses the threshold's units: minutes for outages, gwei for gas.
 * After the dispute window anyone can run scripts/settle.ts to finalise it.
 */
import { PublicKey } from "@solana/web3.js";
import { decodeMarket, explorer, send, tx } from "../src/lib/chain";
import { conn, flags, loadKeypair, signer } from "./common";

async function main() {
  const f = flags();
  if (!f.market) throw new Error("Pass --market <address>");
  const address = new PublicKey(f.market);
  const info = await conn.getAccountInfo(address);
  if (!info) throw new Error("Market not found");
  const m = decodeMarket(address, info.data);
  const key = loadKeypair(f.key ?? (f.dispute ? undefined : "target/reporter-keypair.json"));

  if (f.dispute) {
    const sig = await send(conn, key.publicKey, signer(key), tx.dispute(key.publicKey, m));
    console.log(`Disputed. Market is void: holders redeem at the opening price. ${explorer(sig)}`);
    return;
  }
  if (f.reading === undefined) throw new Error("Pass --reading <value>");
  if (Date.now() < m.pool.expiryTs) throw new Error(`Too early. Market ends ${new Date(m.pool.expiryTs).toISOString()}`);
  const sig = await send(conn, key.publicKey, signer(key), tx.propose(key.publicKey, m, Number(f.reading)));
  console.log(`Proposed ${f.reading}. Final after ${m.disputeSecs / 60} minutes unless the creator disputes. ${explorer(sig)}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

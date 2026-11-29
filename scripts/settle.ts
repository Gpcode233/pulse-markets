/**
 * Keeper: settles every market that is ready. Safe to run on a schedule.
 *
 *   pnpm tsx scripts/settle.ts            # once
 *   pnpm tsx scripts/settle.ts --watch 60 # every 60 seconds
 *
 * - Pyth markets past expiry: posts the fully verified Pyth update that straddles
 *   expiry through the Pyth receiver, then calls settle_with_pyth in the same batch.
 * - Reporter markets past the dispute window: finalize.
 * - Markets with no result 7 days after expiry: void_stale.
 */
import { HermesClient } from "@pythnetwork/hermes-client";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import { sendTransactions } from "@pythnetwork/solana-utils";
import { explorer, fetchMarkets, send, tx, type Market } from "../src/lib/chain";
import { HERMES, anchorWallet, conn, flags, loadKeypair, signer } from "./common";

const keeper = loadKeypair();
const wallet = anchorWallet(keeper);
const hermes = new HermesClient(HERMES);
const VOID_AFTER = 7 * 86_400_000;

async function settlePyth(m: Market) {
  const expiry = Math.floor(m.pool.expiryTs / 1000);
  const update = await hermes.getPriceUpdatesAtTimestamp(expiry, [m.oracle], { encoding: "base64" });
  const receiver = new PythSolanaReceiver({ connection: conn, wallet: wallet as any });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(update.binary.data);
  await builder.addPriceConsumerInstructions(async (account) => [
    { instruction: tx.settleWithPyth(m, account(`0x${m.oracle}`))[0], signers: [] },
  ]);
  const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000, tightComputeBudget: true });
  const sigs = await sendTransactions(txs, conn, wallet as any);
  const price = update.parsed?.[0]?.price;
  console.log(`✓ settled ${m.slug} ${m.address.toBase58()} at ${price ? Number(price.price) * 10 ** price.expo : "?"}  ${explorer(sigs[sigs.length - 1])}`);
}

async function tick() {
  const now = Date.now();
  for (const m of await fetchMarkets(conn)) {
    try {
      if (m.status === "active" && now >= m.pool.expiryTs + VOID_AFTER) {
        const sig = await send(conn, keeper.publicKey, signer(keeper), tx.voidStale(keeper.publicKey, m));
        console.log(`✓ voided stale ${m.slug} ${explorer(sig)}`);
      } else if (m.status === "active" && m.settlement === "pyth" && now >= m.pool.expiryTs) {
        await settlePyth(m);
      } else if (m.status === "proposed" && now >= m.proposedAt + m.disputeSecs * 1000) {
        const sig = await send(conn, keeper.publicKey, signer(keeper), tx.finalize(keeper.publicKey, m));
        console.log(`✓ finalized ${m.slug} ${explorer(sig)}`);
      }
    } catch (e) {
      console.error(`✗ ${m.slug} ${m.address.toBase58()}: ${e instanceof Error ? e.message : e}`);
    }
  }
}

async function main() {
  const f = flags();
  await tick();
  if (f.watch) {
    const ms = Number(f.watch) * 1000 || 60_000;
    setInterval(() => tick().catch((e) => console.error(e)), ms);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

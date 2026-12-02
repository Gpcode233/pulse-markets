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
import { PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { USDC_MINT, explorer, fetchMarkets, send, tx, type Market } from "../src/lib/chain";
import { PREDICT_PROGRAM_ID, discoverMirrors } from "../src/lib/predict";
import { HERMES, PYTH_API_KEY, anchorWallet, conn, flags, loadKeypair, signer } from "./common";

const keeper = loadKeypair();
const wallet = anchorWallet(keeper);
if (!PYTH_API_KEY) console.warn("PYTH_API_KEY not set: Hermes will refuse, so Pyth markets can't settle. Reporter markets still work.");
const VOID_AFTER = 7 * 86_400_000;
const predict = PmAmmClient.fromProvider(
  new AnchorProvider(conn, wallet as never, { commitment: "confirmed" }), PREDICT_PROGRAM_ID, USDC_MINT,
);

/** Resolves each PREDICT mirror the same way its Pulse market settled. */
async function resolveMirrors(all: Market[]) {
  const byAddress = new Map(all.map((m) => [m.address.toBase58(), m]));
  const { mirrors } = await discoverMirrors(conn, all.filter((m) => m.creator.equals(keeper.publicKey)));
  for (const x of mirrors) {
    try {
      const pm = await predict.fetchMarket(new PublicKey(x.predict));
      if (!pm || pm.resolved || Date.now() / 1000 < pm.endTs.toNumber()) continue;
      if (!pm.authority.equals(keeper.publicKey)) continue;
      const m = byAddress.get(x.pulse);
      if (!m || (m.status !== "yes" && m.status !== "no")) {
        if (m?.status === "void") console.warn(`! ${x.name}: Pulse market voided; PREDICT has no void. Resolve by hand.`);
        continue;
      }
      const sig = await predict.send.resolveMarket(new PublicKey(x.predict), m.status);
      console.log(`✓ resolved PREDICT mirror ${x.name} → ${m.status.toUpperCase()}  ${explorer(sig)}`);
    } catch (e) {
      console.error(`✗ mirror ${x.predict}: ${e instanceof Error ? e.message : e}`);
    }
  }
}

async function settlePyth(m: Market) {
  if (!PYTH_API_KEY) return;
  // Loaded only when needed: the Pyth receiver SDK pulls in an older web3.js stack.
  const { HermesClient } = await import("@pythnetwork/hermes-client");
  const { PythSolanaReceiver } = await import("@pythnetwork/pyth-solana-receiver");
  const { sendTransactions } = await import("@pythnetwork/solana-utils");
  const hermes = new HermesClient(HERMES, { accessToken: PYTH_API_KEY });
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
  const all = await fetchMarkets(conn);
  for (const m of all) {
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
  await resolveMirrors(await fetchMarkets(conn));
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

/** Shared setup for the operator scripts. Run them with `pnpm tsx scripts/<name>.ts`. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import { RPC_URL } from "../src/lib/chain";

export const conn = new Connection(RPC_URL, "confirmed");

export function loadKeypair(file = process.env.ANCHOR_WALLET || path.join(os.homedir(), ".config/solana/id.json")): Keypair {
  const p = file.replace(/^~/, os.homedir());
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}

export function saveKeypair(file: string, kp: Keypair) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
}

/** Signs with a local keypair, in the shape `send` in chain.ts expects. */
export const signer = (kp: Keypair) => async (t: Transaction, c: Connection) => {
  t.sign(kp);
  return c.sendRawTransaction(t.serialize());
};

/** Minimal Anchor-style wallet for SDKs that want one. */
export const anchorWallet = (kp: Keypair) => ({
  publicKey: kp.publicKey,
  payer: kp,
  async signTransaction<T extends Transaction | VersionedTransaction>(t: T): Promise<T> {
    if (t instanceof VersionedTransaction) t.sign([kp]);
    else t.partialSign(kp);
    return t;
  },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(ts: T[]): Promise<T[]> {
    for (const t of ts) await this.signTransaction(t);
    return ts;
  },
});

/** `--name value` flags. */
export function flags(): Record<string, string> {
  const out: Record<string, string> = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith("--")) out[a[i].slice(2)] = a[i + 1]?.startsWith("--") || a[i + 1] === undefined ? "true" : a[++i];
  }
  return out;
}

export const HERMES = "https://hermes.pyth.network";
/** Hermes needs an API key since Aug 2026: https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes */
export const PYTH_API_KEY = process.env.PYTH_API_KEY || "";
export const hermesHeaders: Record<string, string> = PYTH_API_KEY ? { Authorization: `Bearer ${PYTH_API_KEY}` } : {};

/**
 * Pyth price feed accounts that Pyth keeps updated on-chain ("push" feeds).
 * Same addresses on devnet and mainnet. Reading these needs no Hermes API key.
 */
import { Buffer } from "buffer";
import { PublicKey, type AccountInfo, type Connection } from "@solana/web3.js";

export const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const PYTH_RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/** Push feed account for a feed id (hex, no 0x). Shard 0 is the one Pyth sponsors. */
export function pushFeedAddress(feedHex: string, shard = 0): PublicKey {
  const s = Buffer.alloc(2);
  s.writeUInt16LE(shard);
  return PublicKey.findProgramAddressSync([s, Buffer.from(feedHex.replace(/^0x/, ""), "hex")], PUSH_ORACLE)[0];
}

export interface PriceUpdate {
  feedId: string;
  /** Price in units, exponent already applied. */
  price: number;
  conf: number;
  fullyVerified: boolean;
  /** Unix seconds. */
  publishTime: number;
  prevPublishTime: number;
}

/** Decodes a PriceUpdateV2 account. Returns null if it isn't one. */
export function decodePriceUpdate(info: AccountInfo<Buffer> | null): PriceUpdate | null {
  if (!info || !info.owner.equals(PYTH_RECEIVER)) return null;
  const d = info.data;
  // 8 discriminator, 32 write authority, then VerificationLevel: Partial{u8} = [0, n], Full = [1].
  const full = d[40] === 1;
  let o = full ? 41 : 42;
  const feedId = d.subarray(o, o + 32).toString("hex"); o += 32;
  const raw = d.readBigInt64LE(o); o += 8;
  const conf = d.readBigUInt64LE(o); o += 8;
  const expo = d.readInt32LE(o); o += 4;
  const publishTime = Number(d.readBigInt64LE(o)); o += 8;
  const prevPublishTime = Number(d.readBigInt64LE(o));
  const scale = 10 ** expo;
  return { feedId, price: Number(raw) * scale, conf: Number(conf) * scale, fullyVerified: full, publishTime, prevPublishTime };
}

/** Latest prices by feed id (hex) from the push feed accounts. */
export async function fetchPushPrices(conn: Connection, feeds: string[]): Promise<Record<string, PriceUpdate>> {
  const ids = [...new Set(feeds.map((f) => f.replace(/^0x/, "")))];
  if (!ids.length) return {};
  const infos = await conn.getMultipleAccountsInfo(ids.map((f) => pushFeedAddress(f)));
  const out: Record<string, PriceUpdate> = {};
  infos.forEach((info, i) => {
    const u = decodePriceUpdate(info);
    if (u) out[ids[i]] = u;
  });
  return out;
}

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";

/**
 * Devnet only: asks the PREDICT pm-AMM faucet for 1,000 mock USDC (the collateral Pulse uses on devnet).
 * Proxied server-side so the browser doesn't hit CORS. The faucet limits each wallet to once an hour.
 */
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";

export async function POST(req: Request) {
  if ((process.env.NEXT_PUBLIC_CLUSTER || "devnet") !== "devnet") {
    return NextResponse.json({ ok: false, error: "Faucet is devnet only" }, { status: 400 });
  }
  let wallet: string;
  try {
    wallet = new PublicKey((await req.json()).wallet).toBase58();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad wallet address" }, { status: 400 });
  }
  const r = await fetch(FAUCET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet }),
  });
  const body = await r.json().catch(() => ({}));
  return NextResponse.json({ ok: r.ok && body.ok !== false, ...body }, { status: r.ok ? 200 : r.status });
}

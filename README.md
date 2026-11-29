# Pulse Markets: two-sided event markets on Solana

Built for the [Solana Perps and Prediction Markets Hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets).

Each market asks one yes/no question about the next 48–72 hours:

| Market | Question | Settled by |
| --- | --- | --- |
| SOL drawdown | Will SOL close at or below the threshold at expiry? | Pyth SOL/USD price at expiry |
| Staking outage | Will the protocol be down for the stated time? | Named reporter, then a dispute window |
| Weekend gas spike | Will ETH gas be at or above the threshold? | Named reporter, then a dispute window |

People who want cover buy **Yes**. People who think it won't happen buy **No**, and that side pays them when the event doesn't happen. Liquidity providers fund both sides and earn the trading fee.

## How the money works

- **Complete sets.** Every $1 of USDC in the vault backs exactly 1 Yes plus 1 No. Whichever side wins redeems $1 per share, so the losing side always pays the winning side. The vault can't run short, whatever the AMM math does.
- **pm-AMM** ([Paradigm](https://www.paradigm.xyz/2024/11/pm-amm)). The pool holds Yes reserve `x = L·g(−z)` and No reserve `y = L·g(z)`, where `z = (y − x)/L`, `g(z) = zΦ(z) + φ(z)` and the Yes price is `Φ(z)`. Buying `n` shares costs `L·(g(z + n/L) − g(z))` in closed form, with no solver. All on-chain maths is Q48 fixed-point, and every rounding step favours the pool.
- **Dynamic liquidity.** `L = L_base · sqrt(time left / term)`. As expiry nears, the pool releases reserves to the LPs as idle Yes/No, so it loses less to traders who know the answer late. The price stays the same.
- **Exits.** Any position can be sold back before trading closes, which is 15 minutes before expiry. Merge 1 Yes + 1 No back into $1 at any time before settlement.
- **Void.** A disputed reporter result or a market that nobody settles within 7 days becomes Void. Yes is then paid at the opening price and No at 1 − opening price, so nobody is locked in.

## Program (`programs/pulse_markets`)

Anchor 1.x. Files: `lib.rs` (instructions), `state.rs` (accounts), `math.rs` (pm-AMM), `pyth.rs` (PriceUpdateV2 reader).

| Instruction | Who | What |
| --- | --- | --- |
| `create_market(id, args)` | creator | Opens a market at a chosen price with ≥ $10, seeding the pool. |
| `buy(side, shares, max_cost)` / `sell(side, shares, min_proceeds)` | anyone | Trades against the pool with slippage limits. |
| `split(amount)` / `merge(amount)` | anyone | USDC ↔ Yes + No. |
| `add_liquidity(amount, min_lp)` / `remove_liquidity(lp, min_yes, min_no)` | LP | Funds the pool. Leftover shares come back as a position. |
| `settle_with_pyth` | anyone | Pyth markets: needs the update straddling expiry, Full verification and a tight confidence band. |
| `propose(reading)` → `dispute` / `finalize` | reporter → creator / anyone | Reporter markets. The reporter can't be the creator. |
| `void_stale` | anyone | Voids the market 7 days after expiry if it was never settled. |
| `redeem` | holder | Pays the winning shares, once. |

PDAs: market `["market", creator, market_id]`, vault `["vault", market]`, position `["position", market, owner]`.

## Tests

```bash
# Rust unit tests for the fixed-point maths (needs Rust + Solana tools; WSL on Windows)
cargo test -p pulse_markets --lib

# Build the program, then the TypeScript tests (LiteSVM, no validator needed)
anchor build
cd tests && npm install && npm test
```

- `tests/engine.test.ts` covers the UI's float engine: pricing, decay, refusals, no round-trip profit, and 100 random runs that stay fully backed under every outcome.
- `tests/program.test.ts` runs the real `.so` in LiteSVM. It checks UI/program quote parity, slippage, account constraints, every settlement path including forged Pyth updates, disputes, void, LPs, random solvency runs and compute limits.

## Deploy to devnet

```bash
solana config set --url devnet
solana airdrop 2
anchor build                      # program id is already synced to target/deploy/pulse_markets-keypair.json
anchor deploy --provider.cluster devnet
cp target/idl/pulse_markets.json src/idl/   # the app reads the program id and layout from here
```

Keep `target/deploy/pulse_markets-keypair.json` safe. It holds the program address.

## Open the markets

The creator wallet (`~/.config/solana/id.json`, or `ANCHOR_WALLET`) needs devnet SOL and devnet USDC
(`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, from https://faucet.circle.com/).

```bash
pnpm tsx scripts/create-markets.ts --deposit 20 --hours 72
```

This opens three markets from live data: SOL settles on the Pyth SOL/USD feed, with the threshold set below the live Pyth price. The outage and gas markets are settled by a reporter key. The script saves a new reporter key to `target/reporter-keypair.json` unless you pass `--reporter`. Flags are listed at the top of `scripts/create-markets.ts`.

## Settle

```bash
pnpm tsx scripts/settle.ts --watch 60                                  # keeper: Pyth settlement, finalize, void
pnpm tsx scripts/report.ts --market <address> --reading 75             # reporter posts the result after expiry
pnpm tsx scripts/report.ts --market <address> --dispute                # creator rejects it inside the window
```

The keeper posts the fully verified Pyth update that straddles expiry through the Pyth receiver, then calls `settle_with_pyth`.

## Frontend

```bash
pnpm install
pnpm dev
```

Every price, pool, position and balance in `/app` and on the landing page is read from chain (`src/lib/chain.ts`). Live SOL prices come from Pyth Hermes. Trades are real devnet transactions signed by the connected wallet. `src/lib/pmAmm.ts` mirrors the program's pricing for quotes, and the program tests check that both agree.

| Env var | Default |
| --- | --- |
| `NEXT_PUBLIC_RPC_URL` | `https://api.devnet.solana.com` |
| `NEXT_PUBLIC_CLUSTER` | `devnet` |
| `NEXT_PUBLIC_USDC_MINT` | Circle devnet USDC |
| `NEXT_PUBLIC_MARKET_CREATORS` | empty, so every market on the USDC mint is shown. Set it to your creator address to hide others. |

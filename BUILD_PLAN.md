# Build plan

One Next.js app. The page and the worker share `lib/` and one SQLite file. No second service.

The gap agent is phases 0 to 3. Do them in order. A phase that fails its check stops that agent. Do not skip ahead to a swap. The research agent is a separate track. It may start once phase 1 is writing prices. It does not unlock a gap-agent swap, and a gap-agent refusal does not stop it.

## Setup, already chosen

The Base pages below were checked against this plan on 4 Dec 2026. They do not add a service.

- [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview) and [List Tokenized Stocks](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks) are the read path. `nav_price` is the reference, already multiplied. The pool price is separate. A missing or stale `nav_price` refuses.
- [Builder Stack](https://docs.base.org/get-started/builder-stack) is credits. Use the Coinbase Developer Platform signup credits for the RPC and the server wallet. Do not add Birdeye, CoinGecko, or another price API to get a number the token list already publishes.
- [Assign User Attributes](https://docs.base.org/build-on-base/assign-user-attributes): a [Builder Code](https://docs.base.org/specifications/builder-codes/for-agent-developers) goes on a swap, in phase 3. Base Verify stays out. Visitors do not sign in.

## Phase 0 — scaffold

Done when `npm test` passes and `npm run dev` shows the empty page.

- Rule in `lib/rule.ts`: buy, sell, or refuse. The model is not in this function.
- Worker tick writes a row. Pool price is intentionally empty, so the row is a refusal.
- Page reads that log.

## Phase 1 — prices, still no trades

Done when a few days of rows exist for NVDAc, TSLAc, and AAPLc, and each row has a published value, a pool price, and a gap.

- Read `nav_price`, `nav_price_updated_at`, `contract_address`, and `multiplier` from the Coinbase token list. Store the address with the row. Refuse when `nav_price` is missing or the timestamp is older than the 24-hour heartbeat. Compare `nav_price` with the pool price per token. Do not multiply `nav_price` by `multiplier` again.
- Read the Aerodrome pool price with viem, for that contract address. Ignore pools too thin to fill `MAX_TRADE_USD`.
- Count rows whose absolute gap is larger than `MIN_GAP_BPS` after a round trip.

Check: if that count is zero, the gap agent stops at the refusal log. Do not invent trades for that book. The research track still runs on these prices.

## Phase 2 — the public record

Done when the page shows gap-agent holdings only if a trade has happened, and every gap-agent row shows both prices, the decision, and the result against buying once and holding. Visual design is [FRONTEND.md](FRONTEND.md). Do not invent a second palette.

- Value balances with `balanceOfUI`. One token is not permanently one share. The multiplier is applied here, on the balance, not on `nav_price`.
- Holding is allowed to win. The score says so.
- When research rows exist, show them on their own book. A paper action is labeled paper and has no transaction hash.

## Phase 3 — one real swap, only if phase 1 found a gap

Done when one gap-agent row has a transaction hash, the row was written before the swap was sent, and the size is inside `MAX_TRADE_USD`.

- Fund the server wallet with a small amount of our own USDC.
- Register that wallet for a Builder Code (`POST https://api.base.dev/v1/agents/builder-codes`) and append the ERC-8021 suffix on the swap. A read-only tick does not need the code.
- The worker rejects the order in code before it is sent. Bankr may be the pipe. A prompt is not the cap. Also refuse when `paused_features` is set, the feed is frozen, or `isAuthorized` is false for the agent wallet.
- A missing location check on Bankr means no swap. Record that refusal.
- No visitor trade button. No Base Verify step. No US-user trading path.
- The research agent does not send this swap and does not share this wallet.

## Research track

Start after phase 1 is recording prices. Spec: [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

Done when NVDAc has one paper decision row beside a gap-agent row for the same published value and pool price, the scores are reproducible from fixtures, and a failed gate cannot be overridden by the model.

- Scoring functions are pure TypeScript with tests. The model is not in those functions.
- The paper book uses the same `MAX_TRADE_USD` and the same published value. It does not write the gap agent's row.
- Ship NVDAc first. Add TSLAc and AAPLc after one name reconciles.
- A 2% premium stores a wait on a new buy even when the company score is high. A wide discount does not, by itself, create a buy.

## Phase 4 — submit

Done when the X post with the demo tags @buildonbase and the quest form is in before 12 Dec 2026, 23:59 UTC.

- Show gap-agent refusals in the demo if that is what the log contains.
- Show research-agent waits and paper fills as paper.
- Leave out a token, a login, a fee, and a visitor trade button.

## Out of this plan

Token launch, x402, whale copying, user deposits, a paid data resale, a second service, a model that chooses the gap agent's trade, and a research-agent order on the gap agent's wallet.

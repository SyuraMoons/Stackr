# Build plan

One Next.js app. The page and the worker share `lib/` and one SQLite file. No second service.

Do the phases in order. A phase that fails its check stops the plan. Do not skip ahead to a swap.

## Phase 0 — scaffold

Done when `npm test` passes and `npm run dev` shows the empty page.

- Rule in `lib/rule.ts`: buy, sell, or refuse. The model is not in this function.
- Worker tick writes a row. Pool price is intentionally empty, so the row is a refusal.
- Page reads that log.

## Phase 1 — prices, still no trades

Done when a few days of rows exist for NVDAc, TSLAc, and AAPLc, and each row has a published value, a pool price, and a gap.

- Read `nav_price` and `nav_price_updated_at` from the Coinbase token list. Refuse when the timestamp is stale.
- Read the Aerodrome pool price with viem. Ignore pools too thin to fill `MAX_TRADE_USD`.
- Count rows whose absolute gap is larger than `MIN_GAP_BPS` after a round trip.

Check: if that count is zero, stop. The product is the refusal log. Do not invent trades for the demo.

## Phase 2 — the public record

Done when the page shows holdings only if a trade has happened, and every row shows both prices, the decision, and the result against buying once and holding.

- Value balances with `balanceOfUI`. One token is not permanently one share.
- Holding is allowed to win. The score says so.

## Phase 3 — one real swap, only if phase 1 found a gap

Done when one decision row has a transaction hash, the row was written before the swap was sent, and the size is inside `MAX_TRADE_USD`.

- Fund the server wallet with a small amount of our own USDC.
- The worker rejects the order in code before it is sent. Bankr may be the pipe. A prompt is not the cap.
- A missing location check on Bankr means no swap. Record that refusal.
- No visitor trade button. No US-user trading path.

## Phase 4 — submit

Done when the X post with the demo tags @buildonbase and the quest form is in before 12 Dec 2026, 23:59 UTC.

- Show refusals in the demo if that is what the log contains.
- Leave out a token, a login, a fee, and a second agent.

## Out of this plan

Token launch, x402, news, whale copying, user deposits, a paid data resale, and an LLM that chooses the trade.

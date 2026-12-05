# Build plan

**Session change, 4 Dec 2026.** Read this before writing more code. Each visitor connects a Base wallet. That address is their session. The balance is the USDC in that wallet. Run spends that session only. Another address is another balance and another book. Stackr does not custody the funds. A US session is refused before any swap. Sepolia is out.

Stop building a single server wallet as the balance the page shows, a timer as the only way a tick starts, a config balance, and copy that says the visitor only watches. Keep the published value, the pool price, the gap rule, and the research score. Key every decision row by the wallet address that pressed Run. The price timer may keep logging public prices. It is not the session.

One Next.js app. The page and the worker share `lib/` and one SQLite file. No second service.

The gap agent is phases 0 to 3. Do them in order. A phase that fails its check stops that agent. Do not skip ahead to a swap. The research agent is a separate track. It may start once phase 1 is writing prices. It does not unlock a gap-agent swap, and a gap-agent refusal does not stop it.

## Setup, already chosen

The Base pages below were checked against this plan on 4 Dec 2026. They do not add a service.

- [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview) and [List Tokenized Stocks](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks) are the read path. `nav_price` is the reference, already multiplied. The pool price is separate. A missing or stale `nav_price` refuses.
- [Builder Stack](https://docs.base.org/get-started/builder-stack) is credits. Use the Coinbase Developer Platform signup credits for the RPC. The trading balance is the connected wallet. Do not add Birdeye, CoinGecko, or another price API to get a number the token list already publishes.
- [Assign User Attributes](https://docs.base.org/build-on-base/assign-user-attributes): a [Builder Code](https://docs.base.org/specifications/builder-codes/for-agent-developers) goes on a swap from the connected wallet. Base Verify stays out. The session is the wallet address, not an account.

**Status, 5 Dec 2026.** Phase 0 done. Phase 1 is in code and logging (published value, Aerodrome pool price, round-trip cost); it is done when the multi-day row count below exists. Phase 2 is partial: wallet connect and the USDC read work, but Run writes no decision and rows have no address. Phases 3 and the research track are not started. With the deadline on 12 Dec, the research agent is at risk: no daily-price source is chosen yet.

## Phase 0 — scaffold (done)

Done when `npm test` passes and `npm run dev` shows the empty page.

- Rule in `lib/rule.ts`: buy, sell, or refuse. The model is not in this function.
- Worker tick writes a row per watched stock.
- Page reads that log.

## Phase 1 — prices, still no trades

Done when a few days of rows exist for NVDAc, TSLAc, and AAPLc, and each row has a published value, a pool price, and a gap.

- Read `nav_price`, `nav_price_updated_at`, `contract_address`, and `multiplier` from the Coinbase token list. Store the address with the row. Refuse when `nav_price` is missing or the timestamp is older than the 24-hour heartbeat. Compare `nav_price` with the pool price per token. Do not multiply `nav_price` by `multiplier` again.
- Read the Aerodrome pool price with viem, for that contract address. Ignore pools too thin to fill `MAX_TRADE_USD`.
- Count rows whose absolute gap is larger than the trade threshold: `max(MIN_GAP_BPS, measured round-trip bps)`. `MIN_GAP_BPS` is a floor, not the whole cost. An unmeasurable round trip refuses.

Check: if that count is zero, the gap agent stops at the refusal log. Do not invent trades for that book. The research track still runs on these prices.

## Phase 2 — the session

Done when a visitor connects a Base wallet, accepts the session, and presses Run. The page shows that wallet's USDC and, after the tick, a gap row and a research row for that address only. A second address cannot see the first address's rows or balance. Visual design is [FRONTEND.md](FRONTEND.md). Do not invent a second palette.

- The balance on the page is the connected wallet's USDC. Stackr does not hold it.
- Share counts, when a position exists, use `balanceOfUI`. One token is not permanently one share. The multiplier is applied on the balance, not on `nav_price`.
- Holding is allowed to win. The score says so.
- The research row is paper, labeled paper, and has no transaction hash.
- A US session is refused before Run sends a swap. Record that refusal.

## Phase 3 — a swap from the session, only if the gap rule passes

Done when one gap row for the connected address has a transaction hash, the row was written before the swap was sent, and the size is inside `MAX_TRADE_USD`. The funds are that wallet's USDC.

- The visitor accepts the swap in their wallet. Stackr does not custody the USDC and does not fund a server wallet for them.
- Register a Builder Code (`POST https://api.base.dev/v1/agents/builder-codes`) and append the ERC-8021 suffix on the swap. A tick that refuses does not need the code.
- The app rejects the order in code before it is sent. Bankr may be the pipe. A prompt is not the cap. Also refuse when `paused_features` is set, the feed is frozen, or `isAuthorized` is false for that wallet.
- A missing location check, or a US session, means no swap. Record that refusal. Open decision: a dapp cannot reliably know the visitor's country. Either rely on Bankr's location verification as the pipe, or add an explicit self-attestation plus geo check. Pick one before building this phase.
- The research agent does not send this swap.

## Research track

Start after phase 1 is recording prices. Spec: [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

Done when NVDAc has one paper decision row beside a gap-agent row for the same published value and pool price, the scores are reproducible from fixtures, and a failed gate cannot be overridden by the model.

- Scoring functions are pure TypeScript with tests. The model is not in those functions.
- The paper book uses the same `MAX_TRADE_USD` and the same published value, on the same session. It does not write the gap row.
- Ship NVDAc first. Add TSLAc and AAPLc after one name reconciles.
- A 2% premium stores a wait on a new buy even when the company score is high. A wide discount does not, by itself, create a buy.

## Phase 4 — submit

Done when the X post with the demo tags @buildonbase and the quest form is in before 12 Dec 2026, 23:59 UTC.

- Show the demo from a connected wallet: Run, then both books for that address.
- Show gap refusals if that is what the rule wrote.
- Show research waits and paper fills as paper.
- Leave out a token, a login, a fee, Sepolia, and a swap from a US session.

## Out of this plan

Token launch, x402, whale copying, taking custody of a visitor's funds, Sepolia, a US swap, a paid data resale, a second service, a model that chooses the gap trade, and a research order on the session wallet.

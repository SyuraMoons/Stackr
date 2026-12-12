# Build plan

**Direction change, 5 Dec 2026.** Read this before writing more code. Stackr is now: agents that earn a stock treasury. Each visitor signs in with a Base wallet, gets their own agent wallet per agent, funds it with USDC, and the agent trades for real to build a stock treasury. Both agents trade for real. Nothing is pooled. Withdrawals go only to the owner. A US visitor gets no agent wallet. Background in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md).

What changes from the previous plan:

- The balance is the agent wallet's, not the visitor's connected wallet. The connected wallet is identity and the withdrawal address.
- The research agent trades for real. "Paper" is gone.
- Every decision row is keyed by agent wallet (owner address + agent id).
- The shared price timer stays. It feeds prices to every agent wallet's tick.

Keep: the published value, the pool price, the gap rule, the round-trip cost check, the research scores, the page design.

One Next.js app. The page and the worker share `lib/` and one SQLite file. No second service.

**Status, 5 Dec 2026.** Phases 1 to 6 are in code. Still open: one real funded swap (phase 4), and checking the research agent's figures against live SEC and Tiingo data (phase 5). Deadline 12 Dec, 23:59 UTC.

## Phase 1 — prices (in code)

Done when a few days of rows exist for NVDAc, TSLAc, and AAPLc, each with a published value, a pool price, and a gap. Keep it running in the background while the rest is built.

## Phase 2 — sign-in and the US check

Done when a visitor connects, signs a message, and the server sets a session for a verified address. A visitor who says they are a US person, or whose request comes from the US, gets a refusal and no agent wallet.

- Replace the address-only cookie in `lib/session.ts` with a signed-message check (SIWE style, nonce, expiry). Anyone can type an address. Only the owner can sign for it.
- Self-attestation checkbox plus a request-country check. Store the refusal.

## Phase 3 — agent wallets, deposit, withdraw

Done when a signed-in visitor creates a gap-agent wallet, sends USDC to it, sees the balance on the page, and withdraws it back to the connected wallet.

- CDP server wallet per (owner address, agent id). Create once, store the mapping in SQLite. Keys: `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`.
- Record deposits and withdrawals as rows, so results are not inflated by new money.
- The signing guard, in one small tested module: allow a swap USDC ↔ watched token inside `MAX_TRADE_USD`, allow a withdrawal to the owner address, refuse everything else. The guard runs before every signature.
- The page states that the agent wallet is held by Stackr's server, before the deposit.

## Phase 4 — gap agent trades

Done when one gap-agent row for a visitor's agent wallet has a transaction hash, the row was written before the swap, and the size is inside the cap.

- Each tick, for each funded gap-agent wallet: run `lib/rule.ts` on the latest prices. Buy, sell what it holds, or refuse.
- Swap path: CDP swap if it routes the token, otherwise a direct Aerodrome router call with viem. Pick one on day one and stick to it. Slippage limit from the measured round trip.
- Refuse when the feed is stale, the pool is too thin, `paused_features` is set, or `isAuthorized` is false.
- Builder Code (ERC-8021 suffix) on every swap and approve. Set `BUILDER_CODE` (ours is `bc_f1n8xtdo`). Verify a tx on Basescan (input ends in the `8021` marker) or at builder-code-checker.vercel.app.

Swap path, as built (found by reading the chain, not by assumption):

- The pools come from factory `0x9CB2…` (Aero Lite), which is not in Aerodrome's Slipstream README. No `SwapRouter` from that README points at it.
- The router that works is Aerodrome's **Metarouter**, `0x0fEf9e88A7b76BCDBF451780C6774FE32965Ee98` (set `AERODROME_CL_ROUTER`). Its source is verified on Sourcify. Its registry maps all three pools to factory `0x9CB2…`.
- A swap is one `execute(0x00, [SwapExactInParams], deadline)` call with `payerIsUser = true`. The router pulls the input with a plain ERC-20 allowance (no Permit2) and sends the output to the agent wallet. `lib/swap.ts` builds it and `lib/guard.ts` allows only that shape, only through a watched token's own USDC pool.
- Checked with `eth_call` and state overrides, no funds: production calldata with the Builder Code suffix passes the guard and simulates cleanly for NVDAc, TSLAc and AAPLc. An impossible `minAmountOut` reverts, so slippage is enforced on-chain.
- `isAuthorized(address)` reverts on NVDAc, so it cannot be read. The agent refuses only on an explicit `false`, and relies on the pre-send simulation to catch a policy block.
- Still not done: one real swap with a funded wallet. Run `scripts/swap-test.ts check`, then `buy 2 --path direct` and `sell all --path direct`, and record the fill price, gas and whether the wallet needed ETH.
- If the gap never clears costs during the build, the honest demo is the refusal log plus one manual test swap labeled as a test.

## Phase 5 — research agent trades (NVDAc first)

Spec: [RESEARCH_AGENT.md](RESEARCH_AGENT.md). Start in parallel with phase 3 if a second person is free.

Built in `lib/research/`: `facts.ts` (the eight figures), `indicators.ts`, `candles.ts`, `score.ts`, `decide.ts`, `llm.ts`, `events.ts`, `report.ts`, and `runResearch.ts`, which reuses `executeDecision` from `lib/runAgent.ts`. Tests use synthetic fixtures.

Done when a funded research-agent wallet holds NVDAc bought on a passing score, the figures match the latest 10-Q when checked by hand (`npm run research:report`), and a failed gate cannot be overridden by the model.

- Pure TypeScript scoring with tests. The model is not in those functions.
- SEC EDGAR facts for the eight fundamentals. Daily prices from Tiingo's free end-of-day API (split-adjusted; the stored history is replaced if Tiingo restates it).
- A model through the Bankr LLM Gateway (`BANKR_API_KEY`), or OpenRouter (`OPENROUTER_API_KEY`) as the fallback, classifies 8-K events and writes a note after the decision. Its output is validated against a strict shape and clamped. It does not see or change the gates.
- Same swap path and same signing guard as the gap agent.
- If time runs out: ship fundamentals and technicals with sentiment marked unknown, and say that unknown sentiment blocks a new buy. Do not drop the gate to make a buy happen.

## Phase 6 — the treasury page

Built: `/agents/[id]` reads `/api/wallets/[agent]/treasury`, which scans deposits first (`lib/deposits.ts`) and computes the result with `lib/treasury.ts`. Done when a signed-in visitor sees, per agent wallet: USDC in, USDC out, stocks held as shares (`balanceOfUI`), every decision with its reason, every hash, and the result against buying the same stocks on day one and holding.

Visual design is [FRONTEND.md](FRONTEND.md). Do not invent a second palette.

## Phase 7 — submit

Done when the X post with the demo tags @buildonbase and the quest form is in before 12 Dec 2026, 23:59 UTC.

- Demo: sign in, fund an agent, a tick with a real decision (a swap or a refusal), the treasury page, a withdrawal.
- Show refusals if that is what the rule wrote.

## Out of this plan

Token launch, x402, pooled funds, withdrawals to a third address, Sepolia, any US session, paid data resale, a second service, a model that chooses the trade.

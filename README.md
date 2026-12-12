# Stackr

**Agents that earn a stock treasury on Base, and show their work.**

Base Stocks Maxxing Season · Track: **Agentic Stock Finance** · Partner: **Bankr** (LLM Gateway)

> [Demo video and X post](https://x.com/SyuraMoons/status/2131814861210563060) · Live app: [mainnet](https://stackr-main.up.railway.app/) · [Base Sepolia testnet](https://stackr-test.up.railway.app/)

You sign in with a Base wallet, fund an agent with USDC (plus a little ETH for gas), and it trades tokenized stocks (NVDAc, TSLAc, AAPLc) from its own wallet to build your treasury. Code makes every trade decision. The rule is fixed before the swap, the decision is written down before the swap, and a small pure function checks every transaction before the server signs it. A language model reads filings and writes notes; it never picks the trade. Each treasury is scored against simply buying the same stocks and holding them, and the page says so when holding wins.

---

## Why Stackr is different

| | Stackr |
|---|---|
| **Real money, real wallets** | Each visitor gets their own agent wallet per agent (Coinbase Developer Platform server wallets). Nothing is pooled. It is not paper trading and it does not just hand you calldata to sign. |
| **Rules decide, the model only classifies** | Both agents decide in deterministic TypeScript. The model's one input is a strictly parsed, clamped classification of each SEC 8-K (−2 to +2, plus an adverse flag) that feeds the 15% sentiment score and the adverse-event gate. It can't override a failed gate, raise a cap or touch a wallet, and it writes its note *after* the decision. |
| **A guard before every signature** | [`lib/guard.ts`](lib/guard.ts) is a pure function (no network, no clock, no config reads). It allows three kinds of transaction and refuses everything else. Every signature, withdrawals included, goes through one entry point (`sendGuarded` in [`lib/cdp.ts`](lib/cdp.ts)), which also refuses if the signing account isn't the wallet the guard checked. |
| **Written before the swap** | Every decision is a database row before any transaction is sent, so a refusal can't be hidden. A fill is recorded only from a confirmed receipt, with amounts read from the Transfer logs. |
| **Scored against holding** | Shares held, USDC left and what was withdrawn, compared with putting each deposit into the same names in equal parts at the NAV on the day it arrived. New money doesn't inflate the result, and a missing price hides the figure instead of guessing it. |
| **Refusals are the honest result** | A printed gap is not a profit. Most ticks are refusals, each with its reason, and they're all shown. |

## Judge's guide: claim → code

| Claim | Where to read it |
|---|---|
| Agents trade real tokenized stocks from their own wallets | [`lib/runAgent.ts`](lib/runAgent.ts) (decision row first, then swap, fill from the receipt), [`lib/swap.ts`](lib/swap.ts) (Metarouter calldata + Builder Code), [`lib/cdp.ts`](lib/cdp.ts) (CDP wallets, `sendGuarded`) |
| The server cannot sign anything outside the allow-list | [`lib/guard.ts`](lib/guard.ts), tested in [`lib/guard.test.ts`](lib/guard.test.ts) |
| Gap agent: pool price vs published NAV | [`lib/rule.ts`](lib/rule.ts), [`lib/rule.test.ts`](lib/rule.test.ts) |
| Research agent: IDS score, gates, exit rule | [`lib/research/score.ts`](lib/research/score.ts), [`lib/research/decide.ts`](lib/research/decide.ts), [`lib/research/indicators.ts`](lib/research/indicators.ts), [`lib/research/facts.ts`](lib/research/facts.ts) |
| The model only classifies 8-Ks, never trades | [`lib/research/events.ts`](lib/research/events.ts), [`lib/research/llm.ts`](lib/research/llm.ts) (strict parse, clamp, Bankr Gateway with OpenRouter fallback) |
| Scored against buy-and-hold | [`lib/treasury.ts`](lib/treasury.ts), [`lib/positions.ts`](lib/positions.ts) |
| Withdrawals go only to the owner; "All as USDC" sells first | [`app/api/wallets/[agent]/withdraw/route.ts`](app/api/wallets/%5Bagent%5D/withdraw/route.ts), [`app/api/wallets/[agent]/cash-out/route.ts`](app/api/wallets/%5Bagent%5D/cash-out/route.ts), [`lib/cashOut.ts`](lib/cashOut.ts) |
| US users are refused before a wallet exists | [`lib/eligibility.ts`](lib/eligibility.ts), [`lib/country.ts`](lib/country.ts) |
| Sign-in is SIWE with a signed session cookie | [`lib/session.ts`](lib/session.ts), [`app/api/auth/`](app/api/auth) |
| NYSE hours and a stale-NAV block | [`lib/marketHours.ts`](lib/marketHours.ts) |
| Every funded wallet is ticked on a timer | [`worker/tick.ts`](worker/tick.ts), [`worker/index.ts`](worker/index.ts) |
| Testnet runs the same rules on mock tokens | [`contracts/src/`](contracts/src), [`lib/testnet.ts`](lib/testnet.ts) |

## Two agents, two ways to earn

**Gap agent. Earns from the price gap.** It compares Coinbase's published value (NAV) for a stock token with the Aerodrome pool price on Base. It buys when the pool is cheaper by more than the measured round-trip cost (at least 1%), sells what it holds when the pool is richer by more than that, and otherwise refuses and records why. It's the check a mint-and-redeem desk runs, cut down to what a normal wallet can do: a pool swap. → [HOW_IT_WORKS.md](HOW_IT_WORKS.md)

**Research agent. Earns by picking and timing companies.** It scores the company behind the token:

- **IDS** = 0.45 × fundamentals (eight figures from SEC EDGAR XBRL) + 0.40 × technicals (Tiingo daily candles: SMA20/50/200, RSI, MACD, ATR, volume) + 0.15 × sentiment (the company's own 8-Ks, classified by the model).

A new buy needs IDS of at least 65, a close above SMA20 above SMA50, positive revenue growth and operating cash flow, at least 80% data coverage, a filing no older than 150 days, known sentiment, no open adverse event, and a pool price no more than 2% above NAV. It exits when the close falls back under SMA20 or the thesis breaks, but holds a sell back while the pool is more than 2% under NAV. → [RESEARCH_AGENT.md](RESEARCH_AGENT.md)

The two agents read the same prices and can disagree: one buys a wide discount, the other waits for the company gates. Both rows are kept.

## How a tick works

```mermaid
flowchart LR
  A[Coinbase NAV list<br/>+ Aerodrome pool price] --> B{Rule / scores<br/>deterministic code}
  S[SEC EDGAR + Tiingo<br/>+ 8-K events] --> B
  B -->|refuse / wait| R[(Decision row<br/>with reason)]
  B -->|buy / sell| W[(Decision row<br/>written first)]
  W --> G{Signing guard<br/>lib/guard.ts}
  G -->|refused| R
  G -->|allowed| X[CDP wallet signs<br/>Metarouter swap<br/>+ Builder Code]
  X --> T[Tx hash on the row<br/>Treasury vs buy-and-hold]
  L[LLM: 8-K classification<br/>Bankr Gateway / OpenRouter] -.strict, clamped.-> S
  B -.after the decision.-> N[LLM note under the row]
```

## Safety: what stops the server from losing your money

The server holds the keys that sign for the agent wallets. That is custody, and the app tells you so before you deposit. So the limits live in code, not in a prompt:

- **Signing guard** ([`lib/guard.ts`](lib/guard.ts), pure and tested). It allows only:
  1. a transfer of USDC, a watched token or ETH **to the wallet's owner** (a withdrawal);
  2. an approve of USDC or a watched token **to the router, inside the cap**;
  3. one single-pool exact-input swap through the router's `execute`, **between USDC and a watched token's own pool, inside the cap and slippage, paid by and delivered back to the agent wallet**.

  Everything else is refused, including extra calldata and any swap deadline more than 10 minutes away. The Builder Code suffix is stripped only when it exactly matches the configured one, and every check still runs after that.
- **Caps:**
  - `MAX_TRADE_USD`: default 25 USDC a trade.
  - `MAX_SLIPPAGE_BPS`: default 1%, enforced onchain through `minAmountOut`. Each trade uses the smaller of this and the gap being chased.
  - `MAX_POSITION_USD` (gap agent): default 100 USDC a stock, counting the larger of market value and net USDC paid, so a falling price doesn't free room to buy more.
  - The research agent never adds to an open position, so it holds at most one trade's worth per name.
- **Freshness:** on mainnet the NAV counts as current only during the NYSE regular session, 15 minutes after the open to the close, with the holiday and early-close calendar ([`lib/marketHours.ts`](lib/marketHours.ts)). Outside it every decision refuses with `outside US market hours`. A stale or missing NAV blocks a trade.
- **Token policy:** a trade is refused when the token has `paused_features` set or `isAuthorized` returns false, and every swap is simulated before it's sent.
- **Eligibility:** US persons, US territories included, are refused before any agent wallet is created (self-attestation plus an offline GeoIP check). The refusal sticks to the address, and in production wallet creation fails closed when the country is unknown.
- **Sign-in:** SIWE through viem's `verifySiweMessage`, so smart-wallet signatures work too. It uses a single-use 5-minute nonce, a same-origin check and an HttpOnly HMAC-signed cookie.
- **Withdrawals:** only to the wallet that signed in, once the agent is stopped. They need a little ETH in the agent wallet for gas. By default stock comes back as its token and nothing is sold. Choose "All as USDC" and, with the agent stopped, it sells each stock through its own pool first (in swaps of up to `MAX_TRADE_USD`, within `MAX_SLIPPAGE_BPS`, refused if the pool pays over 3% below the published value), then sends all the USDC. The sales show in history and positions. A token transfer is simulated first, so a policy block costs no gas. The panel shows each token's shares, value and contract, and can add the token to your wallet.
- **Positions:** each stock held shows shares, average cost, price, value and profit or loss, from the recorded fills. When the log can't account for a balance, the cost shows as not known instead of a guess.
- **Operations:**
  - A per-wallet lock, so overlapping ticks can't trade the same wallet.
  - A per-wallet pause, checked again at every signature, so it stops a run already in progress.
  - Safe shutdown.
  - A cooldown on Run now.
  - Daily caps on model calls: notes per wallet (`LLM_DAILY_PER_WALLET`) and all calls in total (`LLM_DAILY_TOTAL`).
- **Untrusted filings:** 8-K text goes to the model marked as untrusted. The answer is strictly parsed and clamped, and it can only resolve adverse events that are actually open.

## Proof

**Swaps that filled on Base Sepolia.** These ran through the agents' own code path: decision row first, then the guard, then the swap. They used a mock Metarouter that fills at the live mainnet pool price (minus 5 bps), and the agents compared that price with the live mainnet NAV. Testnet skips the market-hours and staleness checks so it can trade at any hour. These three ran on a weekend, when mainnet would have refused them.

| Agent | Action | Size | Tx |
|---|---|---|---|
| Gap | Sell TSLAc (pool richer than NAV by more than the cost) | 1.50 USDC out | [0x9e03…ea59](https://sepolia.basescan.org/tx/0x9e0346539260ef428d6d3635dadbfd1da5c3a83d72c5f2c77239420598c7ea59) |
| Research | Sell NVDAc (exit: close back under SMA20) | 1.30 USDC out | [0x8f6b…f9007](https://sepolia.basescan.org/tx/0x8f6bab295cec9c60d6a0a01a1d7307039b1a054e0d19e8b3ee59727f1b4f9007) |
| Gap | Buy NVDAc (pool cheaper than NAV by more than the cost) | 2.50 USDC in | [0xc1cb…de65](https://sepolia.basescan.org/tx/0xc1cb5aac27cd44ff1abc0c6d74dd10666fc2f86014b5ce822dc046483033de65) |

All three receipts have status success. They were recorded in an earlier testnet database (now in `data/backup/`), so the live testnet app doesn't list them; the links are the proof. These swaps ran before the Builder Code was configured, so their calldata doesn't carry the ERC-8021 suffix. Swaps sent now do.

**Refusals on record.** The mainnet worker logs a decision for every watched stock on every tick. The current log is all refusals, mostly `outside US market hours: weekend`. On weekdays the rest are `gap is inside the cost` and feed timeouts. That is the rule working, and the page shows each one.

**Tests.** `npm test` passes 302 of 302, covering the guard, the gap rule, scoring bands, indicators, XBRL parsing, market hours, eligibility, sessions, swaps, deposits, the treasury maths and the model-call caps. `npm run typecheck` is clean.

**Mainnet.** The production swap calldata, with the Builder Code suffix, passes the guard and simulates cleanly through the Aerodrome Metarouter for NVDAc, TSLAc and AAPLc. This was checked by hand with `eth_call` and state overrides, with no funds spent (see [BUILD_PLAN.md](BUILD_PLAN.md), phase 4). A funded round trip uses `scripts/swap-test.ts … --path direct` from a separate test wallet, with the agent's calldata builder and guard check. Its hash goes here once it has run.

## Built on Base

- **Tokenized stocks (B20).** NAV comes from Coinbase's public token list. Shares are shown with `balanceOfUI` and `uiMultiplier`. Each token is pinned to a fixed contract address for signing ([`lib/pool.ts`](lib/pool.ts)).
- **Aerodrome Metarouter** (`0x0fEf9e88A7b76BCDBF451780C6774FE32965Ee98`). We found by reading the chain that the stock pools sit on factory `0x9CB2…`, which none of the routers in Aerodrome's Slipstream README reach. This is the one router we found that does. See [BUILD_PLAN.md](BUILD_PLAN.md), phase 4.
- **Builder Code `bc_f1n8xtdo` (ERC-8021).** It's on every swap and approve an agent sends. You can verify it on Basescan (the input ends in the `8021` marker) or at builder-code-checker.vercel.app.
- **Coinbase Developer Platform** server wallets, one per visitor per agent.

## Bankr

The research agent's model calls go through the **Bankr LLM Gateway** (`llm.bankr.bot`, OpenAI-compatible) when `BANKR_API_KEY` is set. If `OPENROUTER_API_KEY` is also set, OpenRouter is the fallback, so a gateway failure (for example 402, out of credits) doesn't block research. The gateway serves only model calls. Swaps never go through it, so the signing guard stays the only path to a signature. The daily caps on model calls apply to both providers.

## Try it on Base Sepolia (no real money)

1. Add the network to MetaMask:

   | Field | Value |
   |---|---|
   | Network name | Base Sepolia |
   | RPC URL | `https://sepolia.base.org` |
   | Chain ID | `84532` |
   | Currency symbol | ETH |
   | Block explorer | `https://sepolia.basescan.org` |

2. Get test USDC from the [Circle faucet](https://faucet.circle.com) (choose Base Sepolia). It sends 20 USDC per claim, with no gas needed. Also get some Base Sepolia ETH from any Base Sepolia faucet. You need it to send the USDC, and the agent needs it for gas.
3. Import the token in MetaMask: address `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, symbol `USDC`, decimals `6`. This is the USDC the testnet app uses.
4. Open the testnet app, sign in, confirm you are not a US person, and pick an agent. Send USDC **and about 0.0005 ETH** to the agent wallet it shows you. Without ETH every trade is refused with `No ETH in the wallet for gas`.
5. Press **Run now**, or wait for the timer. Testnet trades at any hour, so you'll see a decision, and a swap when the rule fires.
6. Withdraw once the agent is stopped. It goes back to the wallet you signed in with.

The testnet stocks are mock tokens. A mock router fills them at the live mainnet pool price, and the agents compare that price with the live mainnet NAV, so they apply the same rules to real prices. Testnet skips only the market-hours and staleness checks.

## Run it locally

Needs Node 22.13 or later (`node:sqlite`).

```bash
npm install
cp .env.example .env.local     # fill in keys, never commit them
npm test
npm run dev                    # page + worker, mainnet mode, port 3000
```

| | Mainnet | Testnet |
|---|---|---|
| Start | `npm run dev` (port 3000) | `npm run dev:sepolia` (port 3001) |
| Chain and money | Base, real USDC | Base Sepolia, test USDC |
| Trades | Aerodrome pools | Mock router at the live mainnet price (`npm run testnet deploy` sets it up and writes `.env.sepolia`) |
| Hours | NYSE regular session only | Any hour |
| Database | `data/stackr.sqlite` | `data/stackr-sepolia.sqlite` |

`npm run dev:both` starts both, and the nav switches between them. `npm run tick` runs one worker pass. `npm run research:report` scores one name and prints every figure, gate and the decision, with no wallet and no swap.

**Keys** (in `.env.local`; see `.env.example`):

- **Agent wallets:** CDP keys (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`).
- **Sign-in:** `SESSION_SECRET`.
- **Research agent:** `SEC_USER_AGENT`, `TIINGO_API_KEY` (free), and a model key, either `BANKR_API_KEY` (preferred) or `OPENROUTER_API_KEY`. Without a model key, a new 8-K can't be classified, so sentiment is unknown and a new buy is blocked. With no new 8-K, sentiment counts as neutral (50).
- **Swaps:** `AERODROME_CL_ROUTER` and `BUILDER_CODE`.

Price reads use public endpoints.

## Repo map

| Path | What it is |
|---|---|
| [`lib/guard.ts`](lib/guard.ts) | The signing guard: pure, with the allow-list above |
| [`lib/rule.ts`](lib/rule.ts) | The gap agent's rule |
| [`lib/research/`](lib/research/) | Research agent: `facts` (XBRL), `indicators`, `score`, `decide`, `events` (8-Ks), `llm`, `runResearch` |
| [`lib/runAgent.ts`](lib/runAgent.ts) | Write-before-swap execution, wallet lock and holdings, shared by both agents |
| [`lib/swap.ts`](lib/swap.ts) | Metarouter calldata plus the Builder Code suffix |
| [`lib/treasury.ts`](lib/treasury.ts), [`lib/deposits.ts`](lib/deposits.ts) | Treasury against buy-and-hold, and deposit scanning |
| [`lib/eligibility.ts`](lib/eligibility.ts), [`lib/session.ts`](lib/session.ts) | US check and signed-message sign-in |
| `worker/` | The timer that ticks every funded agent wallet |
| [`contracts/src/`](contracts/src/) | Mock stock token and mock Metarouter, for testnet only |
| [`scripts/swap-test.ts`](scripts/swap-test.ts) | A manual mainnet swap, capped by `SWAP_TEST_MAX_USD` |
| `app/` | Landing, dashboard, markets, stock pages and the agent treasury page |

## What it does not do

- No token launch, no pooled fund, and no deposits from US users.
- No withdrawal to any address except the owner's.
- No model choosing the trade. The model only classifies filings, which feed one scored input, and it can't override a gate or raise a cap.
- No invented trades. A refusal stays a refusal, and if an agent loses to buy-and-hold, the page says so.
- Neither agent can mint or redeem the token, so neither keeps it aligned with the share. Authorized firms do that.

## Known limits

- **Custody.** Stackr's server holds the CDP keys for the agent wallets. The guard limits what it will sign, but it is still custody. This is a hackathon build, so keep deposits small.
- **No funded mainnet swap is recorded yet.** See Proof above.
- **The research agent ships NVDAc only.** TSLAc and AAPLc are registered but stay off until NVDAc's figures are reconciled against the latest 10-Q (`RESEARCH_SYMBOLS`).
- **The wallet lock expires after 5 minutes.** That matches Run now's time limit, so it holds as long as a run finishes within it.
- **Gas isn't subtracted from the result.** It is shown separately.
- **Restart the worker after pulling code.** It runs under `tsx`, which doesn't reload, so a running worker keeps the old rules.

## Next

- **Non-custodial:** the agent spends from the visitor's own Base Account under a spend limit, so Stackr never holds the keys.
- **An earning loop:** sell the research reports (for example over x402) and sweep the revenue into the treasury.
- **More names** on the research agent, once each reconciles.

## Docs

- [HOW_IT_WORKS.md](HOW_IT_WORKS.md): why the pool price and the NAV come apart, and who closes the gap.
- [RESEARCH_AGENT.md](RESEARCH_AGENT.md): every score, band and gate.
- [BUILD_PLAN.md](BUILD_PLAN.md): build order and swap-path findings.
- [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md): hackathon context and nearby products.
- [FRONTEND.md](FRONTEND.md): the design system.

# Stackr

Agents that earn a stock treasury.

A visitor connects a Base wallet and signs in. Stackr gives that visitor their own agent wallets, one per agent. The visitor funds an agent with USDC. The agent researches, trades, and keeps what it earns as tokenized stocks on Base. Each visitor's agents are separate: their own wallet, their own treasury, their own record. Nothing is pooled.

Two agents, two ways to earn the treasury. Both trade for real, from the visitor's agent wallet, inside a size cap.

**Gap agent. Earns from the price gap.** It compares Coinbase's published value for a stock token with the Base pool price. When the pool is cheaper than the published value by more than the round-trip cost, it buys. When the pool is richer by more than the cost, it sells what it holds. Otherwise it refuses and records why. A printed gap is not a profit, so most ticks may be refusals. That refusal is the honest result, and it is shown.

**Research agent. Earns by picking and timing companies.** It scores the company behind the token from SEC filings, daily prices, and primary-source events, then buys, sells, or waits. The scores and gates are code. A language model (through OpenRouter) may classify a filing event and write a note under a decision. It does not change a number or skip a gate. It will not pay more than 2% above the published value. The rules are in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

The page shows, for each of the visitor's agents: USDC in, stocks held (as shares), every decision with its reason, every transaction hash, and the result against buying the same stocks once with the same USDC and holding.

How the two prices come apart is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

## The visitor's flow

1. Connect a Base wallet and sign in (sign a message, so the session is proven, not just an address in a cookie).
2. Confirm you are not a US person. Tokenized stocks on Base are not offered to US users.
3. Pick an agent. Stackr creates that agent's wallet for you, once.
4. Send USDC to it. That is the agent's starting treasury.
5. The agent runs on its timer, or when you press Run. Each decision is written before any swap.
6. Withdraw at any time. A withdrawal goes only to the wallet that signed in.

## Money and keys

- One agent wallet per visitor per agent. A visitor's USDC is never mixed with another visitor's, or with the other agent's.
- The agent wallets are Coinbase Developer Platform server wallets. Stackr's server signs their trades, so Stackr's CDP keys control them. That is custody, and the page says so. Code limits what the server will sign: swaps between USDC and the watched stock tokens, inside `MAX_TRADE_USD`, and withdrawals to the owner's address only.
- A non-custodial version, where the agent spends from the visitor's own Base Account under a spend limit, is the upgrade path. It is not in the first build.

## What it does not do

- No token launch, no x402 fee, no pooled fund, no deposits from US users.
- No withdrawal to any address except the one that owns the agent.
- No model in the trade decision. The model writes notes and classifies events. The rules decide.
- No invented trades. A refusal stays a refusal. If an agent loses to buy-and-hold, the page says so.
- Neither agent can mint or redeem the token, so neither keeps the token aligned with the share. Authorized firms do that.

## Status

In code: the published value (Coinbase token list) and the Aerodrome pool price are read, and a shared worker logs a market row per watched stock every tick. Sign-in is a signed message checked on the server. The US check, agent wallets (create, deposit address, balance, withdraw), the signing guard, the Metarouter swap code, and the per-wallet lock are built. Both agents run through the same write-before-swap flow: the gap agent from `lib/runAgent.ts`, the research agent from `lib/research/runResearch.ts`. Deposits are found by scanning USDC transfers into each agent wallet. The agent page (`/agents/[id]`) shows USDC in and out, shares held, every decision with its reason and hash, and the result against buying and holding.

Not yet checked against the real world:

- No real funded swap has run on mainnet yet. Run `scripts/swap-test.ts` first ([BUILD_PLAN.md](BUILD_PLAN.md), phase 4). On Base Sepolia, through the mock router at live mainnet prices, a gap-agent buy, a gap-agent sell and a research-agent exit sell have filled.
- A worker started before a code change keeps running the old rules: `tsx` does not reload. Restart `npm run dev` (or `dev:both`) after pulling, and always before funding a mainnet wallet.
- The research agent's figures have been tested against synthetic filings, not yet against live SEC and Tiingo data. Run `npm run research:report` with real keys and compare the figures with the latest 10-Q before trusting a score.
- The research agent ships NVDAc only. TSLAc and AAPLc are registered but off until NVDAc reconciles (`RESEARCH_SYMBOLS`).

The order of work is [BUILD_PLAN.md](BUILD_PLAN.md). Hackathon notes are in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The page follows [FRONTEND.md](FRONTEND.md).

## Run

One Next.js app. The page and the worker share `lib/` and `data/stackr.sqlite`. Needs Node 22.5 or later (`node:sqlite`). The worker loads `.env.local` the same way Next does.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker on your machine. The worker ticks every `TICK_MS` (default 5 minutes). `npm run tick` runs one pass and exits.

Two modes, each its own server, worker and database:

| | Mainnet | Testnet |
|---|---|---|
| Start | `npm run dev` (port 3000) | `npm run dev:sepolia` (port 3001) |
| Chain and money | Base, real USDC | Base Sepolia, test USDC |
| Trades | Aerodrome pools | Mock router at the live mainnet price (`npm run testnet deploy` sets it up and writes `.env.sepolia`) |
| Hours | NYSE regular session only | Any hour |
| Database | `data/stackr.sqlite` | `data/stackr-sepolia.sqlite` |

`npm run dev:both` starts both. The nav shows MAINNET or TESTNET, and its switch link opens the same page on the other server. Testnet pages also carry an amber banner.

Keys: the price reads use public endpoints. Agent wallets need CDP keys (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`). The research agent needs `SEC_USER_AGENT` (SEC EDGAR requires a descriptive User-Agent with a contact you choose), `TIINGO_API_KEY` (free, daily candles), and `OPENROUTER_API_KEY` (event classification and the note; without it sentiment is unknown, which blocks a new buy). Keys go in `.env.local`, never in git.

`npm run research:report` scores one name and prints every figure, gate and the decision, with no wallet and no swap.

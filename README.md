# Stackr

Agents that earn a stock treasury.

A visitor connects a Base wallet and signs in. Stackr gives that visitor their own agent wallets, one per agent. The visitor funds an agent with USDC. The agent researches, trades, and keeps what it earns as tokenized stocks on Base. Each visitor's agents are separate: their own wallet, their own treasury, their own record. Nothing is pooled.

Two agents, two ways to earn the treasury. Both trade for real, from the visitor's agent wallet, inside a size cap.

**Gap agent. Earns from the price gap.** It compares Coinbase's published value for a stock token with the Base pool price. When the pool is cheaper than the published value by more than the round-trip cost, it buys. When the pool is richer by more than the cost, it sells what it holds. Otherwise it refuses and records why. A printed gap is not a profit, so most ticks may be refusals. That refusal is the honest result, and it is shown.

**Research agent. Earns by picking and timing companies.** It scores the company behind the token from SEC filings, daily prices, and primary-source events, then buys, sells, or waits. The scores and gates are code. A language model may classify a filing event and write the thesis. It does not change a number or skip a gate. It will not pay more than 2% above the published value. The rules are in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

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

Built: the published value (Coinbase token list) and the Aerodrome pool price are read. A shared worker logs a gap-agent buy, sell, or refuse signal per watched stock every tick. Wallet connect works and shows that wallet's USDC. Sign-in is a signed message checked on the server. The US check, agent wallets (create, deposit address, balance, withdraw), and the signing guard are built; no agent trades yet.

Not built: swaps by the agents, deposit tracking in the ledger, per-visitor books, and the research agent. The order of work is [BUILD_PLAN.md](BUILD_PLAN.md). Hackathon notes are in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The page follows [FRONTEND.md](FRONTEND.md).

## Run

One Next.js app. The page and the worker share `lib/` and `data/stackr.sqlite`. Needs Node 22.5 or later (`node:sqlite`). The worker loads `.env.local` the same way Next does.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker on your machine. The worker ticks every `TICK_MS` (default 5 minutes). `npm run tick` runs one pass and exits.

Keys today: none. The price reads use public endpoints. Agent wallets will need CDP keys (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET`), and the research agent's notes will need `ANTHROPIC_API_KEY`. Keys go in `.env.local`, never in git.

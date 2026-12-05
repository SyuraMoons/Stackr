# Stackr

Stackr runs two agents on the same tokenized stocks. They share the price log and the public page. They keep separate books, and neither one votes on the other's order.

**Gap agent.** It compares Coinbase's published value with the pool price. It buys or sells the connected wallet's USDC only when the gap covers the cost. Otherwise it records a refusal. A language model may explain that row afterward. The explanation does not change the order. The wallet cannot create or redeem tokens, so it cannot pin the token to the share.

**Research agent.** A second book, on paper, asks whether the company is worth holding. It scores filings, daily prices, and primary-source events, then proposes buy, sell, or wait. Paying more than 2% above the published value blocks a new buy. That block is an execution check. It is not the gap trade. The model proposes. A failed gate still refuses. The rules are in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

The page shows both books, every decision, and each result against buying once and holding.

A visitor connects a Base wallet. That address is their session. The design: Run tries both agents on the USDC in that wallet. The gap agent buys, sells, or refuses against it. The research agent records a paper buy, sell, or wait on the same prices, on that session. Another wallet is another session. Stackr does not take custody of the funds. Today connecting works and the page reads that wallet's USDC, but Run does not write a decision yet. See Status. How the two prices come apart is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

## What the page shows

- The connected wallet's USDC, and two books for that address only. The gap book's share count, once positions are tracked (planned), will use the B20 multiplier. One token is not permanently one share. The research book's holdings are paper.
- For each watched stock: Coinbase's published value, the Base pool price, and the gap.
- Both decisions, recorded before any swap: the gap agent's trade or refusal, and the research agent's paper action.
- Each book's result against buying that stock once and holding it.

## What it does not do

- No token launch, no x402 fee, no login, and no custody of a visitor's funds.
- No Sepolia session, and no swap from a US wallet. The intent is to refuse a US session before any swap. No location check exists in the code yet, and no swap is sent at all yet.
- No signal marketplace, copied wallets, or resale of a paid data subscription.
- The research agent does not move the session wallet. A paper fill is never shown as a Base transaction.
- The price gap itself is already published for free by [Mo](https://www.mo.xyz/arbitrage) and [Stockify](https://www.stockify.finance/stocks). Those pages do not trade and do not keep a score. A printed gap is not a profit.

## Status

Built: the published value (Coinbase token list) and the Aerodrome pool price are both read. The worker logs a buy, sell, or refuse row per watched stock every tick. Those worker rows are signals from the shared timer. They are not fills and not any wallet's book. Wallet connect works and shows that wallet's USDC.

Not built: Run does not write a decision for the connected wallet (the table has no address column yet), no swap is sent, there is no location check, and the research agent is specified only. If the gap never clears fees and slippage, the gap agent's honest result is that refusal log. Trades are not invented to fill a demo. The research agent may still record a paper decision on the same prices.

Hackathon notes live in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The order of work is [BUILD_PLAN.md](BUILD_PLAN.md). The public page follows [FRONTEND.md](FRONTEND.md).

Setup uses the public Tokenized Stocks API. The RPC defaults to the public `https://mainnet.base.org`; a Coinbase Developer Platform node can replace it via `BASE_RPC_URL`. A Builder Code is attached only when a session swap is sent. A US session is refused before that swap.

## Run

One Next.js app. The page and the timer share `lib/` and `data/stackr.sqlite`. Needs Node 22.5 or later (`node:sqlite`). The worker loads `.env.local` the same way Next does.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker. The worker ticks every `TICK_MS` (default 5 minutes) and refuses a row whenever a price is missing, stale, or the pool is too thin. `npm run tick` runs one pass and exits.

# Stackr

Stackr runs two agents on the same tokenized stocks. They share the price log and the public page. They keep separate books, and neither one votes on the other's order.

**Gap agent.** A wallet on Base compares Coinbase's published value with the pool price. It buys or sells only when the gap covers the cost. Otherwise it records a refusal. A language model may explain that row afterward. The explanation does not change the order. The wallet cannot create or redeem tokens, so it cannot pin the token to the share.

**Research agent.** A second book, on paper, asks whether the company is worth holding. It scores filings, daily prices, and primary-source events, then proposes buy, sell, or wait. Paying more than 2% above the published value blocks a new buy. That block is an execution check. It is not the gap trade. The model proposes. A failed gate still refuses. The rules are in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

The page shows both books, every decision, and each result against buying once and holding.

Visitors look. They do not connect a wallet, deposit, or place an order. The only real trading money is USDC the builder sends to the gap agent's wallet. How the two prices come apart is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

## What the page shows

- Two portfolios. The gap agent's holdings, valued with the B20 multiplier, and the research agent's paper holdings. One token is not permanently one share.
- For each watched stock: Coinbase's published value, the Base pool price, and the gap.
- Both decisions, recorded before any swap: the gap agent's trade or refusal, and the research agent's paper action.
- Each book's result against buying that stock once and holding it.

## What it does not do

- No token launch, no x402 fee, no login, and no button that trades a visitor's stock.
- No signal marketplace, copied wallets, or resale of a paid data subscription.
- The research agent does not move the gap agent's wallet. A paper fill is never shown as a Base transaction.
- The price gap itself is already published for free by [Mo](https://www.mo.xyz/arbitrage) and [Stockify](https://www.stockify.finance/stocks). Those pages do not trade and do not keep a score. A printed gap is not a profit.

## Status

Scaffold is in place for the gap agent. The worker records a refusal until the pool price is wired. The research agent is specified and not built. If the gap never clears fees and slippage, the gap agent's honest result is that refusal log. Trades are not invented to fill a demo. The research agent may still record a paper decision on the same prices.

Hackathon notes live in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The order of work is [BUILD_PLAN.md](BUILD_PLAN.md). The public page follows [FRONTEND.md](FRONTEND.md).

Setup uses the public Tokenized Stocks API and Coinbase Developer Platform credits. A Builder Code is attached only when the gap agent sends a swap. Visitors are not verified and do not trade.

## Run

One Next.js app. The page and the timer share `lib/` and `data/stackr.sqlite`.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker. The worker refuses every tick until the pool price is wired. That is intentional. `npm run tick` runs one pass and exits.

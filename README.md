# Stackr

Stackr runs two agents on the same tokenized stocks. They share the price log and the public page. They keep separate books, and neither one votes on the other's order.

**Gap agent.** It compares Coinbase's published value with the pool price. It buys or sells the connected wallet's USDC only when the gap covers the cost. Otherwise it records a refusal. A language model may explain that row afterward. The explanation does not change the order. The wallet cannot create or redeem tokens, so it cannot pin the token to the share.

**Research agent.** A second book, on paper, asks whether the company is worth holding. It scores filings, daily prices, and primary-source events, then proposes buy, sell, or wait. Paying more than 2% above the published value blocks a new buy. That block is an execution check. It is not the gap trade. The model proposes. A failed gate still refuses. The rules are in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

The page shows both books, every decision, and each result against buying once and holding.

A visitor connects a Base wallet. That address is their session. Run tries both agents on the USDC in that wallet. The gap agent buys, sells, or refuses against it. The research agent records a paper buy, sell, or wait on the same prices, on that session. Another wallet is another session. Stackr does not take custody of the funds. How the two prices come apart is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

## What the page shows

- The connected wallet's USDC, and two books for that address only. The gap book's share count, when a position exists, uses the B20 multiplier. One token is not permanently one share. The research book's holdings are paper.
- For each watched stock: Coinbase's published value, the Base pool price, and the gap.
- Both decisions, recorded before any swap: the gap agent's trade or refusal, and the research agent's paper action.
- Each book's result against buying that stock once and holding it.

## What it does not do

- No token launch, no x402 fee, no login, and no custody of a visitor's funds.
- No Sepolia session, and no swap from a US wallet. A US session is refused before the swap.
- No signal marketplace, copied wallets, or resale of a paid data subscription.
- The research agent does not move the session wallet. A paper fill is never shown as a Base transaction.
- The price gap itself is already published for free by [Mo](https://www.mo.xyz/arbitrage) and [Stockify](https://www.stockify.finance/stocks). Those pages do not trade and do not keep a score. A printed gap is not a profit.

## Status

Scaffold is in place for the gap agent. The worker records a refusal until the pool price is wired. The research agent is specified and not built. If the gap never clears fees and slippage, the gap agent's honest result is that refusal log. Trades are not invented to fill a demo. The research agent may still record a paper decision on the same prices.

Hackathon notes live in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The order of work is [BUILD_PLAN.md](BUILD_PLAN.md). The public page follows [FRONTEND.md](FRONTEND.md).

Setup uses the public Tokenized Stocks API and Coinbase Developer Platform credits. A Builder Code is attached only when a session swap is sent. A US session is refused before that swap.

## Run

One Next.js app. The page and the timer share `lib/` and `data/stackr.sqlite`.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker. The worker refuses every tick until the pool price is wired. That is intentional. `npm run tick` runs one pass and exits.

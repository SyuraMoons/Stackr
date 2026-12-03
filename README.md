# Stackr

Market makers keep a tokenized stock near the real share with a fixed rule: if the Base pool is far enough from Coinbase’s published value, trade. Stackr automates that check for one wallet that cannot create or redeem tokens. It only buys or sells inside the pool, and only when the gap covers the cost. A public page shows every decision, including the days it does not trade, and the result against buying once and holding.

The automation is a timer and that rule. A language model may explain the decision afterward. It does not decide. How the real firms do this is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

Visitors look. They do not connect a wallet, deposit, or place an order. The trading money is USDC the builder sends to the agent wallet.

## What the page shows

- Holdings, valued with the B20 multiplier. One token is not permanently one share.
- For each watched stock: Coinbase’s published value, the Base pool price, and the gap.
- The decision, recorded before any swap: trade, with the transaction, or no trade.
- The result against buying that stock once and holding it.

## What it does not do

- No token launch, no x402 fee, no login, and no button that trades a visitor’s stock.
- No news alerts, copied wallets, signal marketplace, or resale of a paid data subscription.
- The price gap itself is already published for free by [Mo](https://www.mo.xyz/arbitrage) and [Stockify](https://www.stockify.finance/stocks). Those pages do not trade and do not keep a score. A printed gap is not a profit.

## Status

Scaffold is in place. The worker records a refusal until the pool price is wired. The next check is a log of published value versus pool price for a few liquid names. If the gap never clears fees and slippage, the honest result is that refusal log. Trades are not invented to fill a demo.

Hackathon notes live in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). The real market mechanism is in [HOW_IT_WORKS.md](HOW_IT_WORKS.md). The order of work is [BUILD_PLAN.md](BUILD_PLAN.md).

## Run

One Next.js app. The page and the timer share `lib/` and `data/stackr.sqlite`.

```bash
npm install
cp .env.example .env.local
npm test
npm run dev
```

`npm run dev` starts the page and the worker. The worker refuses every tick until the pool price is wired. That is intentional. `npm run tick` runs one pass and exits.

# Project context: Stackr

Base Stocks Maxxing Season, track **Agentic Stock Finance**.

## One-liner

Stackr automates the market-maker check, not the market-maker privilege. A wallet on Base compares Coinbase’s published value with the pool price, trades its own USDC only when the gap covers the cost, records a refusal otherwise, and publishes the result against buying once and holding. It cannot mint or redeem, so it cannot pin the token to the share. The real mechanism is [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

## Hackathon

- Event: [Stocks Maxxing Season](https://www.base.org/stocksmaxxing). Build window Nov 5–Dec 12, 2026. Submit by **Dec 12, 2026, 23:59 UTC**.
- Track: Agentic Stock Finance, $20,000 Base prize pool. The line we are entering is **research-to-portfolio**: research changes a portfolio, and the change can be checked.
- Submission: a public X post with a video demo tagging @buildonbase, plus the quest form. A video alone is not the whole submission.
- Eligibility: original work on Base. Projects that enable trading for US users are ineligible. This app has no visitor trade button. The agent trades a wallet the builder funded.
- The public quest page we read does not print a 50/25/25 judging split. The [official rules](https://www.base.org/stocksmaxxing/rules) say submissions are scored on the criteria on the quest page, weighted equally unless that page sets different weights.
- Solo builder.

Bankr is a possible execution pipe when the rule says to swap, and Bankr is a partner on this track ($1,000). We are not launching a token, so BaseStonk is out.

## Product

1. **Capital.** The builder sends USDC to the agent wallet once. There is no other funding source. Strangers are not asked to pay for the price check, deposit, or buy a token.
2. **Research.** On a timer, for a short fixed list of B20 stocks, read Coinbase’s published value and the Base pool price. Record time, ticker, both prices, the gap, and the decision **before** any swap.
3. **Rule.** Trade only if the gap is larger than fees plus slippage, the feed is fresh, and the size is inside a cap fixed in advance. Otherwise refuse. This is the same shape of rule a mint-and-redeem desk runs, cut down to a pool swap. A model may write a note under the record after the rule has run. If they disagree, the rule wins. The model is not an AI peg.
4. **Page.** Holdings (using the B20 multiplier), every decision, the transaction hash when a trade happened, and performance against buying once and holding.

Watched names start small: liquid tickers that have a NAV feed and a real pool, such as NVDAc, TSLAc, and AAPLc. The list is fixed before looking at results.

## Why this and not the nearby products

| Already live | What it does | What it does not do |
|---|---|---|
| [Mo](https://www.mo.xyz/arbitrage) | Premium or discount of the onchain price versus the US reference. Says the figure is before costs and is not a profit. | Does not trade, refuse, or score against holding. |
| [Stockify](https://www.stockify.finance/stocks) | Table of onchain price, Nasdaq price, and premium. | Same. A display, not a track record. |
| [Bankr](https://bankr.bot) | Trades tokenized stocks from chat, X, or Telegram, after a location check. | Fills the prompt. It does not require a precommitted gap. |
| [Glider + Bitwise](https://blog.glider.fi/introducing-automated-token-portfolios-atps-by-bitwise-powered-by-coinbase-and-glider/) | Rebalances a user’s wallet to a published model. | Not a gap trade. Not this wallet’s score. |
| [Occupy](https://occupy.virtuals.io/) | Token trading fees buy a shared stock treasury. | Buys because a token traded, not because the stock was cheap versus the published value. |
| [Maat](https://github.com/duongnq2798/maat) | Own treasury, public allow-or-refuse on Base. | The proposal comes from a model, not from this price gap. |

The page is worth building only as the wallet’s record. Rebuilding Mo’s table is not a product.

## Explicitly out

- Token launch, creator-fee treasury, x402 shop, login, user deposits, user trade button.
- News alerts, whale copying, signal marketplace, child agents per ticker, WhatsApp or Telegram as the product.
- Reselling a paid data subscription (TradingView or anything similar). A personal login is not a right to resell the feed.
- Pretending the agent can mint or redeem shares, or that an LLM is what keeps the token aligned with the stock. Base does not run that process. Authorized firms do, with software, for profit.

## Rails

- B20 tokenized stocks: ERC-20, addresses start with `0xb2000000`, 8 decimals. Dividends and splits change `uiMultiplier()`. Use `balanceOfUI`. One token is not permanently one share.
- Token list: https://api.coinbase.com/v1/tokenized-stocks
- NAV feed addresses: https://api.coinbase.com/v1/tokenized-stocks/nav-feeds
- Published value is a reference, not a live bid. Check freshness before acting. Off hours the feed can hold the last value.
- Pool price from Base (Aerodrome is the main venue). A thin pool can print a gap that a real order cannot capture.
- Execution, if the rule passes: a capped swap. Bankr is allowed as the pipe. The rule has to reject the order before it is sent. A sentence in a prompt is not a limit.
- Base B20 trading through Bankr requires location verification and is unavailable in the US, the UK, and sanctioned regions. Quotes are not the same as permission to trade.

## Stack

- Next.js page for the public record.
- A Node worker on a timer.
- Coinbase Developer Platform for the Base RPC and one server wallet. Key in env only, never committed.
- viem for reads. SQLite for the decision log.
- No second RPC vendor, no user-login wallet product, no paid data API.

## Build order

1. Log published value versus pool price for the fixed list, a few times a day, including fees. Count gaps that could survive a round trip.
2. If none do, ship the log of refusals. Stop.
3. If some do, fund the wallet with a small amount of the builder’s USDC, enforce the cap, and record the first real decision before the swap.
4. Public page, demo video, X post, quest form.

## Risk

The gap may never clear costs. Mo already warns that a printed gap is not a profit. A demo that forces trades is a fake track record. The other failure is scope: adding a token, a fee, or a user trade button to make the project look bigger.

# Project context: Stackr

Base Stocks Maxxing Season, track **Agentic Stock Finance**.

## One-liner

Stackr runs two agents on the same B20 stocks. Each visitor connects a Base wallet, and that address is their session. The balance is the USDC in that wallet. Run spends that session only. The gap agent trades it only when Coinbase's published value and the Base pool price differ by more than the cost. The research agent keeps a paper book on that same session: it scores the company and proposes buy, sell, or wait, and it will not pay a premium the execution check rejects. Another wallet is another balance and another book. Neither agent can mint or redeem, so neither can pin the token to the share. The mechanism is [HOW_IT_WORKS.md](HOW_IT_WORKS.md). The research rules are [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

## Hackathon

- Event: [Stocks Maxxing Season](https://www.base.org/stocksmaxxing). Build window Nov 5–Dec 12, 2026. Submit by **Dec 12, 2026, 23:59 UTC**.
- Track: Agentic Stock Finance, $20,000 Base prize pool. The line we are entering is **research-to-portfolio**: research changes a portfolio, and the change can be checked.
- Submission: a public X post with a video demo tagging @buildonbase, plus the quest form. A video alone is not the whole submission.
- Eligibility: original work on Base. Projects that enable trading for US users are ineligible. A US session is refused before any swap. The gap trade spends the connected wallet's USDC, capped, and only after the rule passes. The research agent never sends that transaction.
- The public quest page we read does not print a 50/25/25 judging split. The [official rules](https://www.base.org/stocksmaxxing/rules) say submissions are scored on the criteria on the quest page, weighted equally unless that page sets different weights.

Bankr is a possible execution pipe when the gap rule says to swap, and Bankr is a partner on this track ($1,000). We are not launching a token, so BaseStonk is out.

## Two agents

Same watched list, same published value, same pool price, same size cap (`MAX_TRADE_USD`, default 25 USDC). Two books per session. Two decision rows per tick. Neither row is an input to the other agent's order. Every row is keyed by the wallet address that pressed Run.

1. **Gap agent. The session wallet.** On Run, read Coinbase's published value and the Base pool price. Record time, ticker, both prices, the gap, and the decision **before** any swap. Trade that wallet's USDC only if the gap is larger than fees plus slippage, the feed is fresh, the size is inside the cap, and the session is not in the US. Otherwise refuse. A model may write a note under the row after the rule has run. If they disagree, the rule wins. This is the check a mint-and-redeem desk runs, cut down to a pool swap. The funds stay in the visitor's wallet. Stackr does not hold them.
2. **Research agent. Paper book.** Score the underlying company, then propose buy, sell, or wait. The model may propose. It cannot change a score, skip a mandatory gate, or send a transaction. A new buy also has to pass an execution check: do not pay more than 2% above the published value. A wide discount does not force a buy, and it does not block one. The company gates do that. Paper fills stay labeled as paper.

The default cost gap is 1% (`MIN_GAP_BPS` 100) as a floor. The worker raises it to the pool's measured round-trip cost when that is higher, and refuses when the round trip cannot be measured. Inside that band the gap agent refuses and the research agent may still buy a company that passes its gates. Past a 2% premium the gap agent sells and the research agent will not open a buy. The worked cases are in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

Watched names start small: liquid tickers that have a NAV feed and a real pool, NVDAc, TSLAc, and AAPLc. The list is fixed before looking at results. The research agent ships NVDAc first, then the other two.

## Why this and not the nearby products

| Already live | What it does | What it does not do |
|---|---|---|
| [Mo](https://www.mo.xyz/arbitrage) | Premium or discount of the onchain price versus the US reference. Says the figure is before costs and is not a profit. | Does not trade, refuse, or score against holding. |
| [Stockify](https://www.stockify.finance/stocks) | Table of onchain price, Nasdaq price, and premium. | Same. A display, not a track record. |
| [Bankr](https://bankr.bot) | Trades tokenized stocks from chat, X, or Telegram, after a location check. | Fills the prompt. It does not require a precommitted gap or a company-score gate. |
| [Glider + Bitwise](https://blog.glider.fi/introducing-automated-token-portfolios-atps-by-bitwise-powered-by-coinbase-and-glider/) | Rebalances a user's wallet to a published model. | Not these two books. Not this wallet's score. |
| [Occupy](https://occupy.virtuals.io/) | Token trading fees buy a shared stock treasury. | Buys because a token traded, not because a rule on this list fired. |
| [Maat](https://github.com/duongnq2798/maat) | Own treasury, public allow-or-refuse on Base. | One model proposal. Stackr also keeps the gap rule on its own book and shows both decisions. |

The page is worth building as the two books' record. Rebuilding Mo's table is not a product.

## Explicitly out

- Token launch, creator-fee treasury, x402 shop, login, taking custody of a visitor's funds, a Sepolia session, a swap from a US wallet.
- A visitor-deployed agent, a signal marketplace, whale copying, child agents per ticker, WhatsApp or Telegram as the product. Connecting a wallet starts a session on the two agents that already exist. It does not deploy a new one.
- Reselling a paid data subscription (TradingView or anything similar). A personal login is not a right to resell the feed. The research agent uses SEC EDGAR and a free daily price source. A licensed news feed is out.
- One shared order that averages the two agents. They may disagree. Both rows stay.
- The research agent sending a mainnet swap, raising the cap, or writing the gap agent's row.
- Pretending either agent can mint or redeem shares, or that a model is what keeps the token aligned with the stock. Base does not run that process. Authorized firms do, with software, for profit.
- Inventing a gap-agent fill when the log says refuse. A research-agent paper fill has to be labeled as paper.

## Rails

Checked against the Base docs on 4 Dec 2026. The pages are [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview), [List Tokenized Stocks](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks), [Assign User Attributes](https://docs.base.org/build-on-base/assign-user-attributes), and [Builder Stack](https://docs.base.org/get-started/builder-stack).

- B20 tokenized stocks: ERC-20, addresses start with `0xb2000000`, 8 decimals. Identify a token by `contract_address` from the list. Name and symbol can change onchain. Dividends and splits change `uiMultiplier()`. Use `balanceOfUI` when a balance is shown as shares. One token is not permanently one share.
- `nav_price` is already the token reference: the share price times the current multiplier. Compare it with the pool price per token. Apply the multiplier again only on a balance, via `balanceOfUI`. Applying it to the price and the balance counts the same split or dividend twice.
- Token list: https://api.coinbase.com/v1/tokenized-stocks — public, read-only, no key. Page until `next_page_token` is absent. A missing `nav_price` is not a price. The API does not return a wallet's positions or profit. Both books' scores against holding come from this app's log.
- NAV feeds: https://api.coinbase.com/v1/tokenized-stocks/nav-feeds — Chainlink proxies, 8 decimals, total-return values. The feed moves on a 0.5% change or at least every 24 hours. Nights, weekends, holidays, and corporate actions freeze it on the last value. The gap agent refuses any trade, buy or sell, and the research agent refuses a new buy, when `nav_price_updated_at` is stale. The registry those feeds read is `0x3f3E8cf41cdd3b1D118c16471aB0113DfDDd5CaD`.
- The pool price is a different market (Aerodrome is the main venue). The oracle does not read the pool. A thin pool can print a gap a real order cannot capture. The gap agent ignores pools too thin to fill `MAX_TRADE_USD`.
- Secondary transfers are permissionless. Mint and redeem stay with authorized participants. A policy can still block an address. Before a gap-agent swap, refuse when `paused_features` is set or `isAuthorized` is false for that wallet.
- These tokens are for people outside the United States. A US session is refused before any swap. The connected wallet can swap only after the gap rule passes.
- Execution, if the gap rule passes: a capped swap of that wallet's USDC. The visitor accepts it in the wallet. Bankr is allowed as the pipe. The rule rejects the order before it is sent. A sentence in a prompt is not a limit. That swap carries a [Builder Code](https://docs.base.org/specifications/builder-codes/for-agent-developers): register with `POST https://api.base.dev/v1/agents/builder-codes` and append the ERC-8021 suffix. The code attributes the transaction. It does not check identity. A refusal does not need it. Base Verify stays out. The session is the wallet address.
- Builder Stack is a credit list, not a dependency. Claim the Coinbase Developer Platform signup credits for the RPC and the gap-agent wallet. Leave Birdeye, CoinGecko, Dune, and other paid price offers off the log.
- Base B20 trading through Bankr requires location verification and is unavailable in the US, the UK, and sanctioned regions. Quotes are not the same as permission to trade.

## Stack

- Next.js page for the public record. One app. The worker and the page share `lib/` and one SQLite file.
- Coinbase Developer Platform for the Base RPC. Key in env only, never committed. Signup credits from Builder Stack can cover that; the default today is the public Base RPC. The trading balance is the connected wallet, not a server wallet. No second data vendor.
- viem for reads.
- Research scores are deterministic TypeScript. The model may classify a filing event and write the thesis. It does not write the numbers.
- No second RPC vendor, no login account, no paid data API, no second service for the first research book. The session is a connected Base wallet.

## Build order

1. Log published value versus pool price for the fixed list every tick (default 5 minutes), including fees. Count gaps that could survive a round trip.
2. If none do, the gap agent ships the refusal log. Do not invent trades for that book. The research agent still records paper decisions on those same prices.
3. If some do, a connected wallet can take the swap, inside the cap, after the row is written and the visitor accepts. A US session records a refusal instead.
4. Session page with both books, demo video, X post, quest form.

## Risk

The gap may never clear costs. Mo already warns that a printed gap is not a profit. A demo that forces gap trades is a fake track record. The other failure is scope: folding the research proposal into the session swap, adding a login, custodying funds, or adding a paid feed to make the project look bigger.

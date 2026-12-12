# Project context: Stackr

Base Stocks Maxxing Season, track **Agentic Stock Finance**.

## One-liner

Agents that earn a stock treasury. Each visitor signs in with a Base wallet and gets their own agent wallets. They fund an agent with USDC, and the agent trades for real to build a treasury of tokenized stocks on Base. Two agents, two ways to earn: the gap agent trades the difference between Coinbase's published value and the Base pool price; the research agent buys companies that pass its scores and gates. Every decision is written before the swap, and every treasury is scored against buying once and holding.

## Hackathon

- Event: [Stocks Maxxing Season](https://www.base.org/stocksmaxxing). Build window Nov 5–Dec 12, 2026. Submit by **Dec 12, 2026, 23:59 UTC**.
- Track: Agentic Stock Finance, $20,000 Base prize pool. Theme: agents that earn a stock treasury in novel ways. Our line is **research-to-portfolio**: research changes a real portfolio, and the change can be checked onchain.
- Submission: a public X post with a video demo tagging @buildonbase, plus the quest form. A video alone is not the whole submission.
- Eligibility: original work on Base. Projects that enable trading for US users are ineligible. A US visitor is refused before an agent wallet is created, so no deposit and no swap happen for them.
- The public quest page we read does not print a 50/25/25 judging split. The [official rules](https://www.base.org/stocksmaxxing/rules) say submissions are scored on the criteria on the quest page, weighted equally unless that page sets different weights.

Bankr is a partner on this track ($1,000). Its LLM Gateway serves the research agent's model calls; swaps do not go through Bankr. We are not launching a token, so BaseStonk is out.

## Two agents, per visitor

Each visitor has up to two agent wallets: one for the gap agent, one for the research agent. They fund each one separately. Same watched list, same published value, same pool price, same per-trade cap (`MAX_TRADE_USD`, default 25 USDC). Separate treasuries. Neither agent reads the other's orders or moves the other's funds.

1. **Gap agent. Earns from the gap.** Read Coinbase's published value and the Base pool price. Record time, ticker, both prices, the gap, and the decision **before** any swap. Buy when the pool is cheaper than the published value by more than fees plus slippage. Sell held tokens when the pool is richer by more than that. The feed must be fresh and the size inside the cap. Otherwise refuse. A model may write a note under the row after the rule has run. If they disagree, the rule wins. This is the check a mint-and-redeem desk runs, cut down to a pool swap.
2. **Research agent. Earns by choosing companies.** Score the underlying company, then buy, sell, or wait. The model may classify events and write the thesis. It cannot change a score, skip a mandatory gate, or raise the cap. A new buy also has to pass an execution check: do not pay more than 2% above the published value. Rules in [RESEARCH_AGENT.md](RESEARCH_AGENT.md).

The default cost gap is 1% (`MIN_GAP_BPS` 100) as a floor. The worker raises it to the pool's measured round-trip cost when that is higher, and refuses when the round trip cannot be measured. Worked cases are in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

Watched names start small: NVDAc, TSLAc, and AAPLc. The list is fixed before looking at results. The research agent ships NVDAc first.

## The treasury

- Unit of success: shares of stock held, plus USDC left, valued at the published value. Compared with putting the same USDC into the same stocks on day one and holding.
- Deposits and withdrawals are recorded, so the result is not inflated by new money.
- Holding is allowed to win. The page says so when it does.
- A visitor can withdraw at any time, only to the wallet that signed in.

## Custody, said plainly

The first build uses Coinbase Developer Platform server wallets, one per visitor per agent. Stackr's server holds the keys that sign for them. That is custody, so:

- The server signs only three kinds of transaction: a swap between USDC and a watched stock token inside the cap, a withdrawal to the owner's address, and nothing else. This is enforced in code before signing, not in a prompt.
- Each visitor's funds sit in their own wallet. There is no pooled fund and no shared balance.
- The page tells the visitor this before they deposit.
- Upgrade path, after the hackathon: the agent spends from the visitor's own Base Account under a spend limit, so Stackr never holds the keys.

## Why this and not the nearby products

| Already live | What it does | What it does not do |
|---|---|---|
| [Mo](https://www.mo.xyz/arbitrage) | Premium or discount of the onchain price versus the US reference, before costs. | Does not trade or keep a score against holding. |
| [Stockify](https://www.stockify.finance/stocks) | Table of onchain price, Nasdaq price, and premium. | Same. A display, not a track record. |
| [Bankr](https://bankr.bot) | Trades tokenized stocks from chat after a location check. | Fills the prompt. No precommitted rule, no company-score gate, no treasury record. |
| [Glider + Bitwise](https://blog.glider.fi/introducing-automated-token-portfolios-atps-by-bitwise-powered-by-coinbase-and-glider/) | Rebalances a user's wallet to a published model. | Follows a model portfolio. Does not research or trade a gap. |
| [Occupy](https://occupy.virtuals.io/) | Token trading fees buy a shared stock treasury. | One shared treasury funded by a token. Stackr: each visitor's own treasury, earned by trading rules. |
| [Maat](https://github.com/duongnq2798/maat) | Own treasury, public allow-or-refuse on Base. | One agent, one model proposal. Stackr: two strategies side by side, per visitor, scored against holding. |

## Explicitly out

- Token launch, creator-fee treasury, x402 shop, a pooled fund, a Sepolia session, any session for a US person.
- Withdrawals to any address but the owner's. A model choosing the trade. A model raising the cap.
- A signal marketplace, whale copying, child agents per ticker, WhatsApp or Telegram as the product.
- Reselling a paid data subscription. The research agent uses SEC EDGAR and one free daily price source.
- Pretending either agent can mint or redeem shares, or that it keeps the token aligned with the stock.
- Inventing a fill when the log says refuse.

## Rails

Checked against the Base docs on 4 Dec 2026: [Tokenized Stocks API](https://docs.base.org/sdks/tokenized-stocks/overview), [List Tokenized Stocks](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks), [Assign User Attributes](https://docs.base.org/build-on-base/assign-user-attributes), [Builder Stack](https://docs.base.org/get-started/builder-stack).

- B20 tokenized stocks: ERC-20, addresses start with `0xb2000000`, 8 decimals. Identify a token by `contract_address` from the list. Dividends and splits change `uiMultiplier()`. Use `balanceOfUI` when a balance is shown as shares. One token is not permanently one share.
- `nav_price` is already the token reference: the share price times the current multiplier. Compare it with the pool price per token. Apply the multiplier again only on a balance.
- Token list: https://api.coinbase.com/v1/tokenized-stocks — public, no key. Page until `next_page_token` is absent. A missing `nav_price` is not a price.
- NAV feeds: https://api.coinbase.com/v1/tokenized-stocks/nav-feeds — Chainlink proxies, 8 decimals. The feed moves on a 0.5% change or at least every 24 hours, and freezes on nights, weekends, holidays, and corporate actions. Both agents refuse a new trade when `nav_price_updated_at` is stale.
- The pool price is a different market (Aerodrome is the main venue). A thin pool can print a gap a real order cannot capture. Ignore pools too thin to fill `MAX_TRADE_USD`.
- A policy can block an address. Before a swap, refuse when `paused_features` is set or `isAuthorized` is false for the agent wallet.
- These tokens are for people outside the United States. A US visitor gets no agent wallet. Bankr also blocks the US, the UK, and sanctioned regions.
- Every swap carries a [Builder Code](https://docs.base.org/specifications/builder-codes/for-agent-developers): register with `POST https://api.base.dev/v1/agents/builder-codes` and append the ERC-8021 suffix.

## Stack

- One Next.js app. The page and the worker share `lib/` and one SQLite file.
- Coinbase Developer Platform: server wallets for the agent wallets, and optionally the RPC. Keys in `.env.local` only.
- viem for reads and for building the swap.
- Sign-in with the connected wallet (signed message). The session cookie holds a verified address, not a claimed one.
- Research scores are deterministic TypeScript. A model through the Bankr LLM Gateway (`BANKR_API_KEY`, default `claude-haiku-5.5`), falling back to OpenRouter (`OPENROUTER_API_KEY`, slug in `OPENROUTER_MODEL`, default `anthropic/claude-haiku-5.5`), capped per wallet and per day, classifies 8-K events and writes a note under a decision. It never sets a score or a gate.
- Research data: SEC EDGAR company facts and filings (`SEC_USER_AGENT`), and Tiingo end-of-day candles of the underlying stock (`TIINGO_API_KEY`).
- No paid data API, no second service.

## Risk

- **Time.** Everything is in code, but no real funded swap has run yet and the research agent has not been checked against live data. Build order in [BUILD_PLAN.md](BUILD_PLAN.md) puts one real round trip first.
- **The gap may never clear costs.** Then the gap agent's honest treasury is its starting USDC and a refusal log. Do not force trades.
- **Custody.** A bug in the signing guard loses a visitor's money. Keep the cap small, keep the guard simple and tested, and say on the page that this is a hackathon build.
- **Losing to holding.** Either agent may underperform buy-and-hold. Show it.

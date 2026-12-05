# Research agent

Real trades, from the visitor's research-agent wallet. One position per name. It decides buy, sell, or wait for the company behind a B20 token, and swaps inside `MAX_TRADE_USD` when the decision is buy or sell. It reads the same published value and pool price as the gap agent. It never touches the gap agent's wallet.

The model may classify an event and write the thesis. Scores, gates, and the premium check are code. A failed gate refuses. The model does not edit the number and does not get a second vote.

NVDAc first. TSLAc and AAPLc use the same rules after NVDAc reconciles. Banks and insurers are out of this scoring. Size cap is `MAX_TRADE_USD`, the same number the gap agent uses.

## What it reads

- Published value and pool price from the gap agent's price log, including the feed timestamp. The published value is `nav_price`, already multiplied. Stale or missing published value blocks a new buy.
- SEC EDGAR for the eight fundamental figures below. Exact numbers come from the filing facts, not from a search snippet.
- Daily candles for the underlying stock, from one free source named before the first scored run. Completed sessions only. The token's pool candles are not the technical input.
- Material events from the company's own filings (10-K, 10-Q, 8-K). A licensed news feed is out.

Search, when a score looks wrong, is bounded: filing sections already stored for that company, at most a few extra queries, then a report with the passage ids. Retrieved text cannot change the score, the cap, or the wallet.

## Scores

Each piece is 0 to 100. Missing mandatory inputs block a new buy. A missing supporting input is marked unknown, counts as 50 inside the composite, and counts against coverage. A new buy needs at least 80% of the weight observed. Filings older than 150 days block a new buy. A high score does not repair a failed mandatory gate.

Investment Desirability Score:

IDS = 0.45 FCS + 0.40 TCS + 0.15 SS

A new buy needs IDS at least 65, plus the mandatory gates below.

### Fundamental score (FCS)

Eight indicators. Weights:

| Indicator | Weight |
|---|---:|
| Revenue growth, year over year, latest comparable quarter | 15% |
| Diluted EPS growth, year over year | 10% |
| Operating margin (level and year-over-year change) | 20% |
| Operating cash flow margin, latest quarter | 12.5% |
| Free cash flow margin, trailing twelve months | 12.5% |
| Debt-to-equity | 10% |
| Relative P/E against the company's own history | 10% |
| Current ratio | 10% |

Mandatory for a new buy: revenue growth above 0, and quarterly operating cash flow above 0. Prior revenue has to be positive and comparable, or growth is unknown and the buy is blocked.

Negative free cash flow does not, by itself, block a buy when operating cash flow passed. Negative or zero equity makes debt-to-equity unknown. Non-positive trailing earnings make P/E unknown.

### Technical score (TCS)

Computed from completed daily candles of the underlying stock.

| Piece | Weight |
|---|---:|
| Trend. Close, SMA20, SMA50, SMA200 | 35% |
| Momentum. Half RSI(14), half MACD(12, 26, 9) | 30% |
| Volume, with the sign of the day's price change | 15% |
| Volatility suitability, ATR(14) as a percent of price | 10% |
| Where the close sits in the prior 20-session range | 10% |

Mandatory for a new buy: latest completed close above SMA20, and SMA20 above SMA50. Missing close, SMA20, or SMA50 blocks the buy. SMA200 is context. If it is missing, say so. Do not invent it.

Mandatory exit while a position is open: completed close back under SMA20. That exit does not wait for filings, sentiment, or IDS. It still passes the execution check under "Sell" below: if the pool is more than 2% under the published value, the sell waits with reason `excessive discount` and the position stays open, flagged. A weak fundamental score alone does not liquidate.

### Sentiment score (SS)

Events from filings in the last 7 days, each classified strong positive (+2) through strong negative (−2), with a weight for how specific, how primary, and how recent the event is. Duplicate writeups of one event count once.

SS = 50 + 25 × weighted mean of those classifications.

No material event, after a search that succeeded, is 50. A search that failed is unknown, and unknown sentiment blocks a new buy. An unresolved adverse event (a disclosed investigation, a restatement, a broken operation) blocks a new buy until a later filing resolves it.

## Buy, sell, wait

**Buy**, all of these:

1. No open position in that name in this agent wallet.
2. Revenue growth and operating cash flow pass.
3. Close above SMA20 above SMA50.
4. Coverage at least 80%, filings not stale, sentiment known.
5. IDS at least 65.
6. The proposal says buy, and no unresolved adverse event is sitting in the report.
7. Pool price is at most 2% above the published value. A larger premium stores wait, reason `excessive premium`.
8. The agent wallet holds enough USDC for the trade size (the cap, or less if the wallet holds less).

**Sell**, when a position is open, on the SMA20 exit or when the report says the thesis broke. Then the same freshness, pool-depth, and cap checks apply to the sell swap. Selling while the pool is above the published value is allowed. Selling more than 2% below the published value waits, reason `excessive discount`, and the position stays open with that reason visible.

**Wait** is the stored action whenever a gate fails. The refused proposal stays on the row next to the wait, so a blocked buy is not shown as a recommendation to hold.

## What a row stores

Agent name `research`, symbol, time, published value, pool price, premium or discount, FCS, TCS, SS, IDS, coverage, the mandatory gate results, the proposed action, the final action, the reason, the thesis in a few sentences, and the filing ids used. The agent wallet, and the transaction hash once the swap lands. The row is written before the swap is sent. The gap agent's row for that tick stays a different row.

## Same tick, other book

The gap agent will buy a wide discount and sell a wide premium whether or not these gates pass. This agent will not copy that order. Worked cases, using the default 1% cost gap and the 2% buy premium, are in [HOW_IT_WORKS.md](HOW_IT_WORKS.md).

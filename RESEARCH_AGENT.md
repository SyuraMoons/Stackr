# Research agent

Real trades, from the visitor's research-agent wallet. One position per name. It decides buy, sell, or wait for the company behind a B20 token, and swaps inside `MAX_TRADE_USD` when the decision is buy or sell. It reads the same published value and pool price as the gap agent. It never touches the gap agent's wallet.

The model may classify an event and write the thesis. Scores, gates, and the premium check are code. A failed gate refuses. The model does not edit the number and does not get a second vote.

NVDAc first. TSLAc and AAPLc use the same rules after NVDAc reconciles. Banks and insurers are out of this scoring. Size cap is `MAX_TRADE_USD`, the same number the gap agent uses.

## What it reads

- Published value and pool price from the gap agent's price log, including the feed timestamp. The published value is `nav_price`, already multiplied. Stale or missing published value blocks a new buy. On mainnet the published value also counts as stale outside the NYSE regular session (from 09:45 to 16:00 New York time on trading days, see `lib/marketHours.ts`), because the feed sits still then while the pool keeps trading. A buy or an exit sell signalled at night or on a weekend waits, with reason `outside US market hours: ...`, and the position stays open until the next session. The exit signal comes from completed daily closes, so waiting for the open loses no information. Base Sepolia skips this check.
- SEC EDGAR for the eight fundamental figures below. Exact numbers come from the filing facts, not from a search snippet.
- Daily candles for the underlying stock, from Tiingo's free end-of-day API (split-adjusted). Completed sessions only: a bar dated today in New York counts after 16:30 there. If Tiingo restates the history (a split or dividend), the stored bars are replaced. The token's pool candles are not the technical input.
- Material events from the company's own 8-Ks. A licensed news feed is out. The agent classifies 8-Ks from the last 30 days (so an adverse event is not missed because the agent was off) and each filing is classified once. SS uses the last 7 days. Adverse events stay open for 180 days of stored history until a later filing names them as resolved.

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

## How a raw figure becomes 0 to 100

Each indicator is linear between these points and flat beyond the ends. They live in `BANDS` in `lib/research/score.ts`, and the tests pin them. Change them here and there together, and before the first scored run, not after seeing a result.

| Indicator | Points (value → score) |
|---|---|
| Revenue growth | −10% → 0, 0% → 30, 10% → 60, 25% → 85, 50% → 100 |
| Diluted EPS growth | −20% → 0, 0% → 30, 15% → 65, 30% → 85, 60% → 100 |
| Operating margin, level | 0% → 0, 10% → 40, 20% → 65, 35% → 90, 50% → 100 |
| Operating margin, change over a year | −5 pts → 0, 0 → 50, +5 pts → 100. The indicator is 0.7 level + 0.3 change, or the level alone with no prior year. |
| Operating cash flow margin | 0% → 0, 10% → 40, 25% → 75, 40% → 100 |
| Free cash flow margin, TTM | −5% → 0, 0% → 20, 10% → 55, 25% → 85, 40% → 100 |
| Debt to equity | 0 → 100, 0.5 → 85, 1 → 65, 2 → 35, 4 → 0 |
| P/E over the median of its own last 8 quarter-end P/Es (needs 4 points) | 0.7 → 100, 1.0 → 65, 1.3 → 35, 1.8 → 0 |
| Current ratio | 0.8 → 0, 1.0 → 30, 1.5 → 65, 2.0 → 85, 3.0 → 100 |
| RSI(14) | 30 → 20, 50 → 60, 60 → 100, 70 → 90, 80 → 50, 90 → 30 |
| ATR(14) as % of price | 0 → 40, 0.5 → 70, 1 → 100, 3 → 100, 5 → 50, 8 → 10 |

Other technical pieces:

- **Trend:** the share of these that hold, times 100: close > SMA20, close > SMA50, SMA20 > SMA50, close > SMA200, SMA50 > SMA200. It needs at least three of them to be computable, and with a short history SMA200 simply drops out and is noted.
- **MACD half of momentum:** 100 when the MACD line is above its signal and above zero, 70 above the signal and below zero, 30 below the signal and above zero, 0 below both.
- **Volume:** latest volume over the mean of the 20 sessions before it. Heavy (1.5× or more) scores 100 on an up day and 0 on a down day, light (0.5× or less) scores 50, and a flat day scores 50.
- **Range:** the latest close's position in the high-low range of the 20 sessions before it, times 100.

Quarterly figures come from XBRL company facts. Cash-flow items are reported year to date, so a quarter is that year-to-date minus the one before, and the fourth quarter is the full year minus nine months. Diluted EPS for a fourth quarter is derived the same way, so it is an approximation. Capex is an outflow, so free cash flow is operating cash flow minus its absolute value. A concept the company does not tag is unknown, never zero.

SS weights: an event's weight is its specificity (0.2 to 1, from the classifier) times its recency (1 today, falling to 0.5 at seven days). One event written up twice counts once, the later writeup replacing the earlier.

## What the model sees and does

It reads one 8-K's text (cut to 12,000 characters, and told it is untrusted) and returns a strict JSON object: an event key, a −2 to +2 classification, a specificity, an adverse flag, and the keys of open adverse events the filing resolves. Anything that does not fit the shape is a failure, a failure makes sentiment unknown, and unknown sentiment blocks a new buy. It can only resolve an event that is actually open. After a decision is final, if the scores asked for a trade (a buy or sell proposal, executed or blocked), it writes a short note, stored as text and shown under the row. Routine waits get no note and no model call.

A thesis break, for the sell rule, means an unresolved adverse event while a position is open.

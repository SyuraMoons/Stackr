# Frontend

The page is a dark trading dashboard for two agents on tokenized stocks. This file is the short contract for it. The code in `app/globals.css` and `components/` is the source for details.

## What the page is for

A visitor connects a Base wallet and signs in. Each agent has a card. From the card the visitor creates their own agent wallet, funds it with USDC, presses Run, and withdraws. Each agent wallet is a separate treasury: USDC, stocks held as shares, decisions, hashes, and the result against holding. A second visitor sees only their own agent wallets.

The home page is visible before a wallet connects: stat row, both agent cards, markets, and the worker log. The treasuries stay hidden until the visitor signs in.

## Rules that do not get waived

1. Every color and font comes from a token in `:root`. No raw hex outside it.
2. Text is at least 4.5:1 on the surface it sits on. Edges that carry meaning (buttons, chips, the wallet menu) are at least 3:1, so they use `--border-strong`. `--border` is decorative only.
3. Every control shows `:focus-visible` (2px accent outline, offset 3px). Hit areas are at least 44px.
4. `prefers-reduced-motion` is respected. No sideways scroll at 390px. `overflow-x: clip` on `html` and `body`.
5. No invented figures. A missing value is a sentence ("No published value", "Pool price not wired", "No decisions yet."). It is never a zero or a dash.
6. Color is never the only signal. Buy, Sell, Refuse, Wait, Stale, Live, Deposit, Withdraw, and Above threshold are words.
7. Numbers use `.num` (Geist Mono, tabular). A negative gap uses the minus sign (U+2212) and the unit: `−124 bps`. Times are UTC, `YYYY-MM-DD HH:MM UTC`.
8. Formatting lives in `lib/format.ts` and is tested. Display prices are 2 to 4 decimals. The full stored value goes in a `title`.
9. A hash links only when the log has one. A decision written before its swap lands shows Pending, not a hash.
10. The shared worker log is labeled as such. It is never shown as a visitor's treasury. Its buy and sell rows are signals, not fills. Before a deposit, the page says plainly that the agent wallet is held by Stackr's server and withdraws only to the visitor's wallet.

## Material

Dark by default. Measured on the surfaces they sit on:

| Token | Hex | Job | On `--surface` |
|---|---|---|---|
| `--bg` | `#0b0d10` | Page | |
| `--surface` | `#12151a` | Cards, nav | |
| `--surface-2` | `#181c22` | Table header, hover, meter track | |
| `--border` | `#262b33` | Decorative edges | |
| `--border-strong` | `#5b6471` | Controls, meaningful edges | 3.05 |
| `--text` | `#e6e8eb` | Body | 14.9 |
| `--text-soft` | `#9aa3ae` | Labels, notes | 7.16 |
| `--buy` | `#3fb950` | Buy, Live, Above threshold | 7.20 |
| `--sell` | `#f85149` | Sell | 5.46 |
| `--warn` | `#d29922` | Not wired, Wrong network, Stale | 7.25 |
| `--accent` | `#4c8dff` | Primary button, focus | 5.72 |

Dark text (`--on-accent`) on the accent button is 6.08. Add a new pair only after measuring it on every surface it can sit on.

Radius: `--radius` 10px on cards, `--radius-sm` 6px on buttons, pills for chips and badges. No shadows. Depth is a surface step plus a 1px border.

## Type

Geist for the interface, Geist Mono for numbers, addresses, and hashes, both through `next/font/google`. Sizes: 13, 14, 16, 20, 28px. Small uppercase labels are allowed on stat tiles and table headers.

## Layout

```
Nav (sticky)   Stackr | Dashboard Agents Markets | status chips | wallet
Dashboard      title
               connect banner (only without a session)
               stat row: USDC | Decisions logged | Last tick | Next tick
               Agents: Gap agent card, Research agent card
               Markets table: symbol, published, pool, gap, status
               Recent activity: worker log, last 10
/agents/[id]   breadcrumbs, heading, Run, the book (gated)
/stocks/[sym]  breadcrumbs, heading, market row, both books (gated)
```

Below 768px the nav links fold behind a Menu button and tables stack as rows. At 1100px the two books sit side by side on the stock page.

Components: `NavBar` (`components/nav.tsx`), `StatRow` (`components/stats.tsx`), `AgentCard` (`components/agents.tsx`), `GapMeter` (`components/gap-meter.tsx`), `MarketTable` and the books (`components/record.tsx`), `ActivityList` (`components/activity.tsx`). Wallet state lives in `SessionProvider` (`components/session.tsx`), mounted in `app/layout.tsx`. `RequireSession` gates the books.

## States

| State | What the visitor reads |
|---|---|
| No session | Banner and Connect in the nav. Cards, markets, and activity are visible. The books are gated. |
| No rows | "No decisions yet." |
| Read failed | The error message in `--text-soft`. |
| Pool unwired | A warn dot and "Pool not wired" in the nav and on the Gap card. |
| Stale published value | The status word "Stale". |
| Refusal | A normal row, in `--text`. Not an alert. |
| Research agent, no research data | The decision row says "Research data unavailable" and why. It is a Wait, not an error. |
| Signed in, no agent wallet | The card says what the agent does and offers "Create agent wallet". |
| Agent wallet, no USDC | The deposit address, the custody sentence, and "Send USDC to start". |
| US visitor | "Tokenized stocks are not offered to US persons." No agent wallet is created. |

## Gap meter

Each watched name shows `|gap| / threshold` as a bar capped at 100%, the signed gap, and a status word: Above threshold, Below threshold, No pool price, No gap, Stale, or No reading. The bar turns `--buy` only when the word is Above threshold.

## Copy

Name the thing and say what happened. Use "published value", "pool price", "gap", "refuse", "treasury", "agent wallet". Do not write a model note as if it chose the order. The rule chooses.

## Check before a visual change

- Grep the diff for hex values outside `:root`.
- Measure any new color pair on `--bg`, `--surface`, and `--surface-2`.
- 1280×800 and 390×844: no sideways scroll, the first screen shows the stat row and the agents.
- Empty log, failed read, stale price, refusal, and a real hash each look like the States table.
- Keyboard: every control shows the focus ring.

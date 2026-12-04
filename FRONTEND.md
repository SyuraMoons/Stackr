# Frontend

The public page is a record of two books, set in Ivory Taupe. This file is the contract for that page. A visual change follows it. The scaffold in `app/globals.css` does not.

Ivory Taupe is the sheet in the reference: warm ivory in the light, sand where the light falls off, one dark warm ink. It is a material, not a marketing theme.

## What the page is for

A visitor checks the log. They do not connect a wallet, deposit, or trade.

The first screen shows the name, one sentence, the shared prices, and the top of both books. The gap book is a wallet on Base. The research book is paper. They can disagree. Both rows stay.

There is no primary button. A transaction hash is a link only when the log has one. A paper row never gets a hash, and it never looks like a Base transaction.

## What binds

These skills apply when the page is built or changed.

| Skill | What it decides here |
|---|---|
| [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Order of work: contrast and keyboard access, then type, color, motion. |
| [Taste](https://github.com/Leonxlnx/taste-skill) | One system, equal left and right edges, real content, quiet motion. |
| [Hallmark](https://github.com/Nutlope/hallmark) | The floor below. Tokens only. No invented figures. |
| [better-colors](https://github.com/jakubkrehel/skills/blob/main/skills/better-colors/SKILL.md), [better-typography](https://github.com/jakubkrehel/skills/blob/main/skills/better-typography/SKILL.md), [better-ui](https://github.com/jakubkrehel/skills/blob/main/skills/better-ui/SKILL.md), [better-layout](https://github.com/jakubkrehel/skills), [better-writing](https://github.com/jakubkrehel/skills), [better-motion](https://github.com/jakubkrehel/skills), [better-accessibility](https://github.com/jakubkrehel/skills) | Token roles, tabular figures, no shadow, copy, focus, reduced motion. |

[diagram-design](https://github.com/cathrynlavery/diagram-design) and [archify](https://github.com/tt-a1i/archify) are for a later figure of the mechanism, in these colors. [frontend-slides](https://github.com/zarazhangrui/frontend-slides) is for the demo deck, in these colors. Neither one is the page.

[scroll-world](https://github.com/oso95/scroll-world) and [ai-website-cloner-template](https://github.com/JCodesMore/ai-website-cloner-template) do not apply. This is not a fly-through, and it is not a copy of Mo or Stockify.

### Floor

These do not get waived.

1. Every color and every font in a component comes from a token in `:root`. No raw hex, no second `font-family`.
2. Body text is at least 4.5:1 on the surface it actually sits on. UI boundaries that carry meaning are at least 3:1. The pairs below were measured. Do not estimate a new one.
3. `:focus-visible` is a 2px solid ink outline, offset 3px, with no transition. Every hash link and every other control gets it.
4. `prefers-reduced-motion: reduce` turns motion off. Content is readable with scripting off.
5. `overflow-x: clip` on `html` and `body`. Never `100vw`.
6. No invented price, gap, fill, hash, holding result, testimonial, or logo. If the log is empty, say so. If the pool read is unwired, say so.
7. No eyebrow, no tracked capitals, no small-caps label. Labels are the body face, a step smaller, sentence case, tracking 0.
8. No purple-to-blue gradient, no emoji icon, no card inside a card, no fake browser window, no skeleton of rows that are not in the log.
9. Color is never the only signal. Buy, sell, refuse, wait, paper, and stale are words.
10. The smallest type is 14px. Weight below 18px is 400 or heavier.

### Recorded exceptions

These are choices, not oversights.

- **One section per screen** (Taste) and **about 80 words a screen** (Hallmark) are for a brochure. The visitor came for the books. Prose stays short. The ledger is allowed to be long.
- **Photographs and a hero scene** (Taste, Hallmark) need a thing to photograph. The record is the thing. No stock photo, no generated trading floor.
- **A card that lifts on hover** (Taste) is for linked cards. A ledger row only changes background.
- **A filled primary button** (better-colors) needs an action. This page has none. Do not invent a call to action to satisfy the rule.

## Material

Four colors from the sheet. OKLCH is recorded so a later step stays on the hue. Components do not read these. They read the roles in the next section.

| Name | Hex | OKLCH | Job |
|---|---|---|---|
| Ivory | `#FAF6EC` | L 0.974, C 0.014, H 88.7 | Page light. The ground. |
| Sand | `#E6D8C8` | L 0.889, C 0.027, H 71.2 | Wash at the far corner. Hover and selected row. |
| Taupe | `#A89A8C` | L 0.694, C 0.026, H 67.4 | Poster color only. Not type, not a chip, not a rule. |
| Ink | `#3A3732` | L 0.338, C 0.010, H 80.7 | Wordmark, body, refuse, wait. |

Taupe on ivory is **2.54:1**. Ink on taupe is **4.33:1**, under 4.5. Ivory on taupe is the same 2.54. Taupe does not carry type and does not sit under type.

Derived steps, same family, measured:

| Name | Hex | OKLCH | Why it exists |
|---|---|---|---|
| Paper | `#F4EFE6` | L 0.954, C 0.013, H 82.4 | Between ivory and sand. A quiet band if a row needs one. |
| Line | `#8C7E70` | L 0.602, C 0.027, H 67.3 | Rules on ivory. **3.65:1**. On sand it is **2.82:1**, so a rule never sits on sand. The row fill is the separator there. |
| Ink soft | `#5C534A` | L 0.448, C 0.019, H 67.3 | Secondary text. **6.97:1** on ivory, **5.38:1** on sand. |

Two hues that are not in the poster. Buy and sell have to be distinguishable, and both are more than 15° from the neutrals and from each other. They are text colors, not fills. Refuse and wait stay ink. Paper is a word, not a third hue. Stale is a word in ink soft, not a yellow.

| Name | Hex | OKLCH | On ivory | On sand |
|---|---|---|---|---|
| Buy | `#3F5136` | L 0.412, C 0.049, H 135.5 | 7.97 | 6.15 |
| Sell | `#6E3A2C` | L 0.411, C 0.077, H 36.0 | 8.44 | 6.52 |

Ink on ivory is 10.98. Ink on sand is 8.47. Ivory on ink is 10.98. Sand on ink is 8.47. Those four are the only light-on-dark pairs.

The scaffold green `#14532d` and the scaffold sell `#9a3412` are not part of this system.

### Wash

One wash on `body`, ivory at the top left falling to sand at the bottom right, interpolated `in oklab`. No second gradient, no noise, no blur orb, no shadow.

Text tokens above were measured on both ends of that wash, so a line can sit anywhere on it. Do not add a color that was only checked on ivory.

### Roles

Primitives and derived steps stay in `:root`. Components use the roles only.

```css
:root {
  --ivory: #faf6ec;
  --paper: #f4efe6;
  --sand: #e6d8c8;
  --taupe: #a89a8c;
  --line: #8c7e70;
  --ink-soft: #5c534a;
  --ink: #3a3732;
  --buy: #3f5136;
  --sell: #6e3a2c;

  --color-bg: var(--ivory);
  --color-bg-wash-end: var(--sand);
  --color-text: var(--ink);
  --color-text-soft: var(--ink-soft);
  --color-line: var(--line);
  --color-row: var(--sand);
  --color-buy: var(--buy);
  --color-sell: var(--sell);
  --color-focus: var(--ink);

  --font-sans: var(--font-newsreader), Palatino, "Palatino Linotype", Georgia, serif;
  --text-meta: 0.875rem;
  --text-body: 1rem;
  --text-lede: 1.25rem;
  --text-title: clamp(2.75rem, 6vw, 4.25rem);

  --space-1: 0.5rem;
  --space-2: 1rem;
  --space-3: 1.5rem;
  --space-4: 2rem;
  --space-5: 3rem;
  --page: 72rem;
  --measure: 40rem;
  --radius: 0;
  --shadow: none;
}
```

`--taupe` is declared so the poster color is not reinvented. Nothing in the layout references it until a large field is designed on purpose, with no small type on it.

Radius stays 0. Shadow stays none. Depth is the wash.

## Type

One family: **Newsreader**, loaded with `next/font/google`, axes `opsz` and `wght`, `display: swap`. Fallback is the scaffold stack: Palatino, Palatino Linotype, Georgia, serif.

| Use | Size | Weight | Line height |
|---|---|---|---|
| Wordmark | `--text-title` | 560 | 0.92 |
| Section title | 1.5rem | 560 | 1.15 |
| Lede | `--text-lede` | 400 | 1.45 |
| Body, table | `--text-body` | 400 | 1.45 |
| Meta, column labels | `--text-meta` | 500 | 1.35 |

Tracking is 0. No italic word inside a roman heading. Prose measure is `--measure` (about 65 characters). The shell is wider than the prose because the books need the width. At 1920px the gutters grow and the shell does not.

Prices, gaps, basis points, and timestamps use `font-variant-numeric: tabular-nums lining-nums`. Prose keeps proportional figures. Numeric columns are right-aligned. Text columns are left-aligned. The header alignment matches its column.

A negative gap uses a minus sign (U+2212), the same glyph every time. The unit is written out: `−124 bps`, not a bare number and not a color.

Times render as `YYYY-MM-DD HH:MM UTC` from `recordedAt`. Do not shift them to the visitor's zone.

Show the precision the log stored. Do not force two decimals, and do not drop a digit to make a column pretty.

## Layout

The stack stays plain CSS in `app/globals.css`. No Tailwind, no component library.

```
html, body     overflow-x: clip
body           the wash
main           max-width: var(--page); margin inline; equal padding
               1.5rem at 390px, 2.5rem from 768px up
```

Reading order in the DOM, and on the page:

1. **Masthead.** "Stackr". One sentence: two agents, one price log, two books. Then the facts that are config, as a sentence, not a label row: watched names, the gap threshold, the size cap. If the pool read is unwired, that sentence says so.
2. **Prices.** One block per watched name. Published value, pool price, gap, and whether the published value is fresh. This is the shared input. It is not a third book.
3. **Gap book.** Heading "Gap". The line under it is "Wallet on Base". Rows from the log.
4. **Research book.** Heading "Research". The line under it is "Paper book". Rows from the log, once they exist. Until they exist, the heading and one sentence: the book is specified and not written yet. Do not draw an empty table of future columns.

From 900px down, the books stack, gap first. The price block is a list, one name at a time. Nothing scrolls sideways.

From 1100px up, the two books sit side by side, equal width, one shared top edge, split by a vertical rule in `--color-line`. They are not cards.

Row padding is 0.75rem vertical. The header rule is 1.5px `--color-line`. Body rules are 1px `--color-line` on ivory. A hovered row uses `--color-row` and drops its rule.

A hash link's hit area is at least 44px in height, from padding, not from a larger font.

## The rows

Gap `kind` is `buy`, `sell`, or `refuse`.

| Log | Words | Color token |
|---|---|---|
| buy | Buy | `--color-buy` |
| sell | Sell | `--color-sell` |
| refuse | Refuse | `--color-text` |

Research actions, when that book exists: "Paper buy", "Paper sell", "Wait". Wait uses `--color-text`. The word Paper is always present on that book's rows, in the row, not only in the heading.

A gap row with `txHash` shows the hash, truncated in the middle, full value on the accessible name, linking to the Base scan page. A gap row without a hash shows nothing in that place. It does not show a dash that could be read as a missing trade.

Columns, in order, only when the data exists:

- When
- Stock
- Decision
- Published value, pool price, gap (once phase 1 is writing them)
- Why
- Against holding, once that figure is computed. The words are "Ahead of holding", "Behind holding", or "Tied", plus the figure. Holding is allowed to win.
- Transaction, gap book only

If a column has no data yet, leave it out. An em dash is not a substitute for a number.

`balanceOfUI` is the only balance the page may show, and the label says it is the share count after the multiplier. One token is not one share.

## States

| State | What the visitor reads |
|---|---|
| No rows | "No decisions yet. The worker writes the first tick after the app starts." |
| Read failed | The error message, in `--color-text-soft`. No retry button. This page only reads. |
| Pool unwired | A fact in the masthead, not a banner and not a toast. |
| Stale published value | The word "Stale" next to that price, in `--color-text-soft`. The decision is still Refuse or Wait, in words. |
| Refusal | A normal row. Not red, not an alert, not an empty state. |
| Paper | The word Paper on the row. No hash. |
| Holding ahead | The words and the figure. The page does not argue with the result. |

## Motion

One transition, on the row background: `background-color 160ms ease-out`. No `transition: all`. Do not animate `width`, `height`, `top`, or `left`.

No entrance on the wordmark. No count-up on a price. A number is readable on the first frame.

Under `prefers-reduced-motion: reduce`, the row background changes with no transition.

## Copy

The voice is the voice in `README.md`. Name the thing. Say what happened.

Use "published value", "pool price", "gap", "refuse", "paper". Do not use "unlock", "seamless", "alpha", "signal", or "AI-powered". Do not write a model note as if it chose the order. The rule chooses. A note, if one is shown later, sits under the reason in `--color-text-soft` and is labeled as a note.

No middle dots joining facts. No arrow glued to a link. The hash link's text is the hash.

## Check before a visual change

- Tokens only. Grep the diff for `#` outside `:root`.
- New pairs measured on ivory and on sand. Body 4.5:1, meaningful UI 3:1.
- First screen at 1280×800 and at 390×844: name, sentence, prices, top of the gap book. No sideways scroll.
- Keyboard: the hash link shows the focus outline. Reduced motion leaves the row still.
- Empty log, failed read, stale price, refusal, and a real hash each look like the table above.
- A paper row cannot be mistaken for a transaction. A refusal cannot be mistaken for a broken page.
- No figure on the page that is not in the log or in config.

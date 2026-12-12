# How the real price stays near the stock

This is the mechanism the gap agent is copying, and the part neither agent can copy.

## Two prices

A tokenized stock on Base, such as NVDAc, is a token that stands for a real Nvidia share held in custody. The real share trades on the stock exchange. The token trades in a pool on Base, mostly on Aerodrome, against USDC.

Those are separate markets, so the prices can differ.

- The exchange price is what people pay for the share.
- Coinbase publishes a reference value from that share price, already adjusted by the token's multiplier when a split or dividend changes how many shares one token represents. That number is the token's reference, so it is compared with the pool's price per token. The multiplier is applied again only when a token balance is converted into shares. The feed updates on a 0.5% move or at least every 24 hours, and it sits still at night, on weekends, and during corporate actions. So on mainnet the agents treat it as current only during the NYSE regular session, from 15 minutes after the 09:30 open until the close (`lib/marketHours.ts`). Outside it, every decision refuses with reason `outside US market hours: ...`. The test network (Base Sepolia) skips this check. It does not buy or sell the token.
- The pool price is whatever the last swap in that pool paid. A small pool moves when one person trades.

Base, the chain, does not spend money to push these together. There is no peg contract and no AI on Base whose job is to align them.

## Who closes the gap

Firms that are allowed to create and redeem the tokens. A normal wallet is not one of them. They hold real shares through a broker. Their software watches both prices and follows a fixed rule:

1. Read the published value and the pool price.
2. Subtract fees and the cost of the trade.
3. If the token in the pool is expensive, create new tokens against real shares and sell those tokens into the pool. Extra supply pushes the pool price down.
4. If the token is cheap, buy tokens from the pool and redeem them for shares. That removes supply and pushes the pool price up.
5. If the gap is smaller than the cost, do nothing.

They run this because the gap is their profit. The software is a timer plus that rule. It is not a language model deciding what Nvidia is "worth." Each market needs its own firms. A desk working on Base does not automatically fix the price on another chain.

This is the same family of rule as a stablecoin mint and redeem, with one difference that matters: the target moves all day, because the share price moves. USDC is aimed at one dollar. NVDAc is aimed at whatever Nvidia is worth right now.

## What a normal wallet can do

It can only trade the pool. It cannot create tokens from shares, and it cannot hand tokens back for shares. So it can buy a token that looks cheap, or sell one that looks expensive, and then it is holding the token or the USDC. It cannot finish the market maker's loop.

That leftover position is why a printed gap is not a profit. The gap also has to clear the fee, the slippage, and the fact that the order itself moves a thin pool. Mo's public page says this outright: the comparison is before costs, and it does not trade.

## What the gap agent automates

The gap agent automates the check and the pool trade, on every tick or when the visitor presses Run. The USDC is the USDC the visitor sent to their own gap-agent wallet. It earns only when the gap really covers the cost, so the treasury it builds may be small, and its log may be mostly refusals.

- Read the published value and the pool price.
- Write them down before any swap.
- Trade in the pool only when the gap covers the cost and the size is inside a cap.
- Otherwise write "no trade."
- Show the result against buying once and holding.

A language model may write a short note under that record so a person can read it. The note runs after the rule. If the model and the rule disagree, the rule wins. The gap agent does not claim to peg the token. It cannot. The firms who can mint and redeem already run the real version, faster, without an AI in the decision.

## What the research agent automates

The research agent has a different job. It asks whether the company is worth holding, using the rules in [RESEARCH_AGENT.md](RESEARCH_AGENT.md). The published value and the pool price still matter, as an execution check on that proposal:

- A new buy may go through when the pool is at or below the published value, or up to 2% above it, and the company gates pass.
- A new buy stops when the pool is more than 2% above the published value. The company score does not override that.
- A discount wider than 2% does not force a buy and does not block one. The company gates decide. The gap agent is the one that treats a wide discount as the trade.

The research agent trades for real, from its own agent wallet, separate from the gap agent's wallet. Each visitor funds each agent separately.

## Same prices, two orders

Defaults: the gap agent needs a gap of at least 1% (`MIN_GAP_BPS` 100), or the pool's measured round-trip cost if that is higher. The cases below assume a round trip under 1%. The research agent refuses a new buy above a 2% premium. A sell for the research agent follows its own exit rule (close back under SMA20, or a broken thesis), not the premium.

| Pool vs published value | Gap agent | Research agent |
|---|---|---|
| 3% cheap | Buy | Buy only if the company gates pass. The discount is acceptable execution. |
| 0.5% cheap | Refuse. The gap is inside the cost. | Buy if the company gates pass. |
| 1.5% rich | Sell | May still buy if the company gates pass. A 1.5% premium is inside the 2% limit. |
| 3% rich | Sell | Do not open a buy. A position it already holds sells only on its own exit rule. Selling into that premium is allowed. |

Both rows are kept. One agent does not cancel the other.

# How the real price stays near the stock

This is the mechanism Stackr is copying, and the part it cannot copy.

## Two prices

A tokenized stock on Base, such as NVDAc, is a token that stands for a real Nvidia share held in custody. The real share trades on the stock exchange. The token trades in a pool on Base, mostly on Aerodrome, against USDC.

Those are separate markets, so the prices can differ.

- The exchange price is what people pay for the share.
- Coinbase publishes a reference value from that share price, adjusted by the token’s multiplier when a split or dividend changes how many shares one token represents. The feed can sit still at night, on weekends, and during corporate actions. It does not buy or sell the token.
- The pool price is whatever the last swap in that pool paid. A small pool moves when one person trades.

Base, the chain, does not spend money to push these together. There is no peg contract and no AI on Base whose job is to align them.

## Who closes the gap

Firms that are allowed to create and redeem the tokens. A normal wallet is not one of them. They hold real shares through a broker. Their software watches both prices and follows a fixed rule:

1. Read the published value and the pool price.
2. Subtract fees and the cost of the trade.
3. If the token in the pool is expensive, create new tokens against real shares and sell those tokens into the pool. Extra supply pushes the pool price down.
4. If the token is cheap, buy tokens from the pool and redeem them for shares. That removes supply and pushes the pool price up.
5. If the gap is smaller than the cost, do nothing.

They run this because the gap is their profit. The software is a timer plus that rule. It is not a language model deciding what Nvidia is “worth.” Each market needs its own firms. A desk working on Base does not automatically fix the price on another chain.

This is the same family of rule as a stablecoin mint and redeem, with one difference that matters: the target moves all day, because the share price moves. USDC is aimed at one dollar. NVDAc is aimed at whatever Nvidia is worth right now.

## What a normal wallet can do

It can only trade the pool. It cannot create tokens from shares, and it cannot hand tokens back for shares. So it can buy a token that looks cheap, or sell one that looks expensive, and then it is holding the token or the USDC. It cannot finish the market maker’s loop.

That leftover position is why a printed gap is not a profit. The gap also has to clear the fee, the slippage, and the fact that the order itself moves a thin pool. Mo’s public page says this outright: the comparison is before costs, and it does not trade.

## What Stackr automates

Stackr automates the check and the pool trade, on a timer, with the builder’s USDC:

- Read the published value and the pool price.
- Write them down before any swap.
- Trade in the pool only when the gap covers the cost and the size is inside a cap.
- Otherwise write “no trade.”
- Show the result against buying once and holding.

A language model may write a short note under that record so a person can read it. The note runs after the rule. If the model and the rule disagree, the rule wins. Letting the model decide would be a different, worse product: slower than the firms above, and able to talk itself into a trade the gap does not pay for.

Stackr does not claim to peg the token. It cannot. The firms who can mint and redeem already run the real version, faster, without an AI in the decision.

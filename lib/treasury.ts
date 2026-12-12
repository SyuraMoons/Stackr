import { formatUnits } from "viem";
import { STOCK_TOKEN_DECIMALS, USDC_DECIMALS } from "./network";
import type { Position } from "./positions";
import type { FillRow, LedgerRow } from "./types";

/** What an agent wallet holds, in base units. */
export type HeldBalances = {
  usdcRaw: bigint;
  tokens: { symbol: string; raw: bigint; shares: string | null }[];
};

export type TreasuryInput = {
  /** The names this agent trades. A deposit is treated as bought in equal parts across them. */
  symbols: string[];
  ledger: LedgerRow[];
  fills: FillRow[];
  balances: HeldBalances;
  /** Published value per token at or around a time, or null when none was logged. */
  publishedAt: (symbol: string, iso: string) => number | null;
  /** Published value per token now. */
  publishedNow: Record<string, number | null>;
  /** Token address (lowercase) to symbol, to name a withdrawn token. */
  symbolByToken: Record<string, string>;
};

export type Treasury = {
  usdcIn: bigint;
  usdcOut: bigint;
  usdcNow: bigint;
  held: { symbol: string; raw: bigint; shares: string | null; value: number | null }[];
  /** USDC plus holdings at the published value now, in dollars. Null when a held token has no price. */
  valueNow: number | null;
  /** Value withdrawn so far, in dollars, valued when it left. Null when a withdrawn token had no price then. */
  withdrawn: number | null;
  /** Dollars deposited. */
  deposited: number;
  /** False when a stock token arrived with no published value logged for that time: the deposit cannot be priced, so no profit is shown. */
  depositsPriced: boolean;
  /** What the deposits would be worth now had each been put into the same names on the day it arrived. Null when a price is missing. */
  holdValue: number | null;
  /** (value now + value withdrawn) minus the hold value. Positive means the agent is ahead of holding. */
  vsHold: number | null;
  vsHoldPct: number | null;
  gasSpentWei: bigint;
};

const usd = (raw: bigint) => Number(formatUnits(raw, USDC_DECIMALS));

/**
 * The treasury's result against buying and holding. Deposits and withdrawals come from the ledger,
 * so new money is never counted as profit. The hold baseline puts each deposit into the agent's
 * names at the published value of that day and values the units now. It never invents a price: a
 * missing one makes the figure null, and the page says why.
 */
export function computeTreasury(input: TreasuryInput): Treasury {
  const { symbols, ledger, balances } = input;
  const chronological = [...ledger].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id - b.id);

  let usdcIn = 0n;
  let usdcOut = 0n;
  let deposited = 0;
  let withdrawn: number | null = 0;
  const units = new Map<string, number>();
  let baselineKnown = symbols.length > 0;
  let depositsPriced = true;

  for (const entry of chronological) {
    if (entry.token === "eth") continue; // gas money, not part of the treasury
    if (entry.token === null) {
      if (entry.kind === "deposit") {
        usdcIn += entry.amount;
        const dollars = usd(entry.amount);
        deposited += dollars;
        for (const symbol of symbols) {
          const price = input.publishedAt(symbol, entry.recordedAt);
          if (price === null || !(price > 0)) {
            baselineKnown = false;
            continue;
          }
          units.set(symbol, (units.get(symbol) ?? 0) + dollars / symbols.length / price);
        }
      } else {
        usdcOut += entry.amount;
        if (withdrawn !== null) withdrawn += usd(entry.amount);
      }
    } else if (entry.kind === "deposit") {
      // Stock that arrived (sent in, or minted by the testnet seed) is money put in, at its published value that day.
      const symbol = input.symbolByToken[entry.token];
      const price = symbol ? input.publishedAt(symbol, entry.recordedAt) : null;
      if (!symbol || price === null || !(price > 0)) {
        depositsPriced = false;
        baselineKnown = false;
        continue;
      }
      const shares = Number(formatUnits(entry.amount, STOCK_TOKEN_DECIMALS));
      deposited += shares * price;
      units.set(symbol, (units.get(symbol) ?? 0) + shares);
    } else if (entry.kind === "withdrawal") {
      // A token leaving is worth its published value when it left.
      const symbol = input.symbolByToken[entry.token];
      const price = symbol ? input.publishedAt(symbol, entry.recordedAt) : null;
      withdrawn = price === null || withdrawn === null ? null : withdrawn + Number(formatUnits(entry.amount, STOCK_TOKEN_DECIMALS)) * price;
    }
  }

  let valueNow: number | null = usd(balances.usdcRaw);
  const held = balances.tokens.map((token) => {
    const price = input.publishedNow[token.symbol] ?? null;
    const value = price === null ? null : Number(formatUnits(token.raw, STOCK_TOKEN_DECIMALS)) * price;
    if (token.raw > 0n) valueNow = value === null || valueNow === null ? null : valueNow + value;
    return { symbol: token.symbol, raw: token.raw, shares: token.shares, value };
  });

  let holdValue: number | null = baselineKnown && deposited > 0 ? 0 : null;
  if (holdValue !== null) {
    for (const [symbol, count] of units) {
      const price = input.publishedNow[symbol] ?? null;
      holdValue = price === null || holdValue === null ? null : holdValue + count * price;
    }
  }

  const vsHold = valueNow !== null && withdrawn !== null && holdValue !== null ? valueNow + withdrawn - holdValue : null;
  const gasSpentWei = input.fills.reduce((sum, fill) => sum + (fill.gasCostWei ?? 0n), 0n);

  return {
    usdcIn,
    usdcOut,
    usdcNow: balances.usdcRaw,
    held,
    valueNow,
    withdrawn,
    deposited,
    depositsPriced,
    holdValue,
    vsHold,
    vsHoldPct: vsHold !== null && holdValue !== null && holdValue > 0 ? vsHold / holdValue : null,
    gasSpentWei,
  };
}

/** One honest sentence for the page, from the figures and nothing else. */
export function vsHoldSentence(treasury: Treasury): string {
  if (!treasury.depositsPriced) return "A stock token was sent in with no published value logged for that time, so profit is not shown.";
  if (treasury.deposited === 0) return "No deposit yet, so there is nothing to compare with holding.";
  if (treasury.vsHold === null) {
    return "No published value was logged for one of these names at a deposit or now, so the comparison with holding is not shown.";
  }
  const amount = Math.abs(treasury.vsHold).toFixed(2);
  if (Math.abs(treasury.vsHold) < 0.005) return "Level with buying the same names on the day of each deposit and holding.";
  return treasury.vsHold > 0
    ? `Ahead of buying and holding by ${amount} USD.`
    : `Holding is ahead by ${amount} USD. The agent trailed buying the same names on the day of each deposit.`;
}

export type TreasuryWire = {
  agent: string;
  address: string;
  network: string;
  /** The names the hold baseline buys with each deposit. */
  baselineNames: string[];
  summary: {
    usdcIn: string;
    usdcOut: string;
    usdcNow: string;
    deposited: number;
    depositsPriced: boolean;
    withdrawn: number | null;
    valueNow: number | null;
    holdValue: number | null;
    vsHold: number | null;
    vsHoldPct: number | null;
    gasEth: string;
    sentence: string;
    held: { symbol: string; shares: string; value: number | null }[];
  };
  ledger: { id: number; kind: "deposit" | "withdrawal"; asset: string; amount: string; txHash: string; recordedAt: string }[];
  fills: { id: number; side: "buy" | "sell"; symbol: string; usdc: string; tokens: string; txHash: string; recordedAt: string }[];
  /** A problem reading deposits, said plainly. Null when the scan was fine. */
  depositNote: string | null;
  /** Stocks held now, with cost and profit. Empty when the wallet holds none. */
  positions: Position[];
  /** Each watched stock token's contract, so a withdrawal can name it and offer to add it to a wallet. */
  tokens: { symbol: string; address: string }[];
  /** Most USDC one swap may move (the guard's cap), so the withdraw panel can say how many swaps a sale takes. */
  maxTradeUsd: number;
};

/** The treasury as the page needs it: strings for amounts, so bigint never reaches JSON. */
export function treasuryWire(args: {
  agent: string;
  address: string;
  network: string;
  baselineNames: string[];
  treasury: Treasury;
  ledger: LedgerRow[];
  fills: FillRow[];
  symbolByToken: Record<string, string>;
  depositNote: string | null;
  positions: Position[];
  tokens: { symbol: string; address: string }[];
  maxTradeUsd: number;
}): TreasuryWire {
  const { treasury } = args;
  const asset = (token: string | null) => (token === null ? "USDC" : token === "eth" ? "ETH" : (args.symbolByToken[token] ?? "token"));
  const decimals = (token: string | null) => (token === null ? USDC_DECIMALS : token === "eth" ? 18 : STOCK_TOKEN_DECIMALS);
  return {
    agent: args.agent,
    address: args.address,
    network: args.network,
    baselineNames: args.baselineNames,
    summary: {
      usdcIn: formatUnits(treasury.usdcIn, USDC_DECIMALS),
      usdcOut: formatUnits(treasury.usdcOut, USDC_DECIMALS),
      usdcNow: formatUnits(treasury.usdcNow, USDC_DECIMALS),
      deposited: treasury.deposited,
      depositsPriced: treasury.depositsPriced,
      withdrawn: treasury.withdrawn,
      valueNow: treasury.valueNow,
      holdValue: treasury.holdValue,
      vsHold: treasury.vsHold,
      vsHoldPct: treasury.vsHoldPct,
      gasEth: formatUnits(treasury.gasSpentWei, 18),
      sentence: vsHoldSentence(treasury),
      held: treasury.held
        .filter((token) => token.raw > 0n)
        .map((token) => ({ symbol: token.symbol, shares: token.shares ?? formatUnits(token.raw, STOCK_TOKEN_DECIMALS), value: token.value })),
    },
    ledger: args.ledger.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      asset: asset(entry.token),
      amount: formatUnits(entry.amount, decimals(entry.token)),
      txHash: entry.txHash,
      recordedAt: entry.recordedAt,
    })),
    fills: args.fills.map((fill) => ({
      id: fill.id,
      side: fill.side,
      symbol: fill.symbol,
      usdc: formatUnits(fill.usdcAmount, USDC_DECIMALS),
      tokens: formatUnits(fill.tokenAmount, STOCK_TOKEN_DECIMALS),
      txHash: fill.txHash,
      recordedAt: fill.recordedAt,
    })),
    depositNote: args.depositNote,
    positions: args.positions,
    tokens: args.tokens,
    maxTradeUsd: args.maxTradeUsd,
  };
}

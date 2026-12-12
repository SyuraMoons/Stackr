import assert from "node:assert/strict";
import test from "node:test";
import { computeTreasury, treasuryWire, vsHoldSentence, type TreasuryInput } from "./treasury.ts";
import type { FillRow, LedgerRow } from "./types";

const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
const near = (a: number | null, b: number, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

let id = 0;
const entry = (kind: LedgerRow["kind"], amount: bigint, recordedAt: string, token: string | null = null): LedgerRow => {
  id += 1;
  return { id, walletId: 1, kind, amount, token, txHash: `0x${id.toString(16).padStart(64, "0")}`, recordedAt };
};

const input = (over: Partial<TreasuryInput>): TreasuryInput => ({
  symbols: ["NVDAc"],
  ledger: [],
  fills: [],
  balances: { usdcRaw: 0n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] },
  publishedAt: () => 100,
  publishedNow: { NVDAc: 110 },
  symbolByToken: { [NVDA]: "NVDAc" },
  ...over,
});

test("the result is the agent's value against what holding the deposit would be worth now", () => {
  // Deposit 100 at a published value of 100: holding is 1 token, worth 110 now.
  // The agent spent 50 on half a token and holds 50 USDC: 50 + 0.5 x 110 = 105.
  const t = computeTreasury(
    input({
      ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")],
      balances: { usdcRaw: 50_000_000n, tokens: [{ symbol: "NVDAc", raw: 50_000_000n, shares: "0.5" }] },
    }),
  );
  near(t.deposited, 100);
  near(t.valueNow, 105);
  near(t.holdValue, 110);
  near(t.vsHold, -5);
  near(t.vsHoldPct, -5 / 110);
  assert.match(vsHoldSentence(t), /Holding is ahead by 5\.00 USD/);
});

test("beating holding is said plainly too", () => {
  const t = computeTreasury(input({ ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")], balances: { usdcRaw: 120_000_000n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] } }));
  near(t.vsHold, 10);
  assert.match(vsHoldSentence(t), /Ahead of buying and holding by 10\.00 USD/);
});

test("a deposit is not profit: more money in moves the baseline with it", () => {
  const one = computeTreasury(input({ ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")], balances: { usdcRaw: 100_000_000n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] } }));
  const two = computeTreasury(
    input({
      ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z"), entry("deposit", 100_000_000n, "2026-05-10T00:00:00Z")],
      balances: { usdcRaw: 200_000_000n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] },
    }),
  );
  // Cash sitting still while the stock rose 10%: behind holding by the same share of the money in.
  near(one.vsHoldPct, -10 / 110);
  near(two.vsHoldPct, -10 / 110);
});

test("a withdrawal is counted at the value it left, so taking money out does not look like a loss", () => {
  const t = computeTreasury(
    input({
      ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z"), entry("withdrawal", 100_000_000n, "2026-05-15T00:00:00Z")],
      balances: { usdcRaw: 0n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] },
    }),
  );
  near(t.usdcOut ? Number(t.usdcOut) / 1e6 : 0, 100);
  near(t.withdrawn, 100);
  near(t.valueNow, 0);
  near(t.vsHold, -10);
});

test("a withdrawn stock token is valued at the published value of that day, and ETH is ignored", () => {
  const t = computeTreasury(
    input({
      ledger: [
        entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z"),
        entry("withdrawal", 50_000_000n, "2026-05-15T00:00:00Z", NVDA), // 0.5 token
        entry("deposit", 10n ** 15n, "2026-05-02T00:00:00Z", "eth"),
      ],
      publishedAt: (_symbol, iso) => (iso < "2026-05-10" ? 100 : 120),
    }),
  );
  near(t.withdrawn, 60);
  near(t.deposited, 100);
});

test("deposits split equally across the agent's names", () => {
  const t = computeTreasury(
    input({
      symbols: ["NVDAc", "TSLAc"],
      ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")],
      publishedAt: (symbol) => (symbol === "NVDAc" ? 100 : 50),
      publishedNow: { NVDAc: 110, TSLAc: 40 },
      balances: { usdcRaw: 100_000_000n, tokens: [{ symbol: "NVDAc", raw: 0n, shares: null }] },
    }),
  );
  // 50 into NVDAc at 100 (0.5 units, worth 55) and 50 into TSLAc at 50 (1 unit, worth 40).
  near(t.holdValue, 95);
});

test("a missing price makes the comparison unknown, never zero", () => {
  const noPriceThen = computeTreasury(input({ ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")], publishedAt: () => null }));
  assert.equal(noPriceThen.holdValue, null);
  assert.equal(noPriceThen.vsHold, null);
  assert.match(vsHoldSentence(noPriceThen), /not shown/);

  const heldNoPrice = computeTreasury(
    input({
      ledger: [entry("deposit", 100_000_000n, "2026-05-01T00:00:00Z")],
      publishedNow: { NVDAc: null },
      balances: { usdcRaw: 0n, tokens: [{ symbol: "NVDAc", raw: 100_000_000n, shares: "1" }] },
    }),
  );
  assert.equal(heldNoPrice.valueNow, null);
  assert.equal(heldNoPrice.vsHold, null);
});

test("with no deposit there is nothing to compare", () => {
  const t = computeTreasury(input({}));
  assert.equal(t.holdValue, null);
  assert.equal(t.vsHold, null);
  assert.match(vsHoldSentence(t), /No deposit yet/);
});

test("gas is the sum of the fills' gas, and a paymaster-paid fill counts as nothing", () => {
  const fill = (gas: bigint | null): FillRow => ({ id: 1, walletId: 1, decisionId: null, side: "buy", symbol: "NVDAc", tokenAddress: NVDA, usdcAmount: 1n, tokenAmount: 1n, gasCostWei: gas, txHash: "0x1", recordedAt: "" });
  assert.equal(computeTreasury(input({ fills: [fill(10n), fill(null), fill(5n)] })).gasSpentWei, 15n);
});

test("the wire format carries strings, never bigint, and names each asset", () => {
  const ledger = [entry("deposit", 25_500_000n, "2026-05-01T00:00:00Z"), entry("withdrawal", 50_000_000n, "2026-05-02T00:00:00Z", NVDA)];
  const treasury = computeTreasury(input({ ledger, balances: { usdcRaw: 1_000_000n, tokens: [{ symbol: "NVDAc", raw: 25_000_000n, shares: "0.25" }] } }));
  const wire = treasuryWire({ agent: "gap", address: "0xabc", network: "base", baselineNames: ["NVDAc"], treasury, ledger, fills: [], symbolByToken: { [NVDA]: "NVDAc" }, depositNote: null, positions: [], tokens: [{ symbol: "NVDAc", address: NVDA }], maxTradeUsd: 25 });
  assert.equal(JSON.stringify(wire).includes("bigint"), false);
  assert.equal(wire.ledger[0].amount, "25.5");
  assert.equal(wire.ledger[1].asset, "NVDAc");
  assert.equal(wire.ledger[1].amount, "0.5");
  assert.deepEqual(wire.summary.held, [{ symbol: "NVDAc", shares: "0.25", value: 27.5 }]);
});

test("stock sent in counts as money put in, so it is not profit", () => {
  // 2 tokens arrive when the published value is 100; they are worth 110 now. Nothing was traded.
  const t = computeTreasury(
    input({
      ledger: [entry("deposit", 200_000_000n, "2026-05-01T00:00:00Z", NVDA)],
      balances: { usdcRaw: 0n, tokens: [{ symbol: "NVDAc", raw: 200_000_000n, shares: "2" }] },
    }),
  );
  near(t.deposited, 200);
  near(t.valueNow, 220);
  assert.equal(t.depositsPriced, true);
  near(t.vsHold, 0);
});

test("a stock deposit with no logged price hides profit instead of guessing", () => {
  const t = computeTreasury(
    input({
      publishedAt: () => null,
      ledger: [entry("deposit", 200_000_000n, "2026-05-01T00:00:00Z", NVDA)],
      balances: { usdcRaw: 0n, tokens: [{ symbol: "NVDAc", raw: 200_000_000n, shares: "2" }] },
    }),
  );
  assert.equal(t.depositsPriced, false);
  assert.equal(t.vsHold, null);
  assert.match(vsHoldSentence(t), /profit is not shown/);
});

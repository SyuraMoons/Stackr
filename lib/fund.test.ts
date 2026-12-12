import assert from "node:assert/strict";
import test from "node:test";
import { MAX_GAS_ETH_WEI, parseAmount } from "./fund.ts";

const usdc = (input: string, max?: bigint) => parseAmount(input, 6, { label: "USDC", max });

test("parseAmount reads whole and fractional USDC without floating point", () => {
  assert.deepEqual(usdc("10"), { ok: true, units: 10_000_000n });
  assert.deepEqual(usdc(" 2.5 "), { ok: true, units: 2_500_000n });
  assert.deepEqual(usdc("0.000001"), { ok: true, units: 1n });
  assert.deepEqual(usdc("0.1"), { ok: true, units: 100_000n });
});

test("parseAmount refuses empty, zero, negative, junk and extra decimals", () => {
  for (const bad of ["", "0", "0.000", "-1", "1e3", "abc", "1.", ".5", "1,000", "0.0000001", "NaN"]) {
    assert.equal(usdc(bad).ok, false, bad);
  }
});

test("parseAmount refuses more than the cap or balance", () => {
  assert.equal(usdc("20", 20_000_000n).ok, true);
  assert.equal(usdc("20.000001", 20_000_000n).ok, false);
  const gas = (input: string) => parseAmount(input, 18, { label: "ETH", max: MAX_GAS_ETH_WEI, optional: true });
  assert.deepEqual(gas(""), { ok: true, units: 0n });
  assert.deepEqual(gas("0"), { ok: true, units: 0n });
  assert.deepEqual(gas("0.0005"), { ok: true, units: 500_000_000_000_000n });
  assert.equal(gas("0.01").ok, true);
  assert.equal(gas("1").ok, false);
});

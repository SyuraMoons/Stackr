import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "./config.ts";
import { modeInfo } from "./mode.ts";
import { decide } from "./rule.ts";
import { DEFAULT_DEMO_SWING_BPS, DEMO_PERIOD_MS, demoLabel, demoShiftBps, demoSwingFrom, shiftedPrice } from "./testnetDemo.ts";

const QUARTER = DEMO_PERIOD_MS / 4;

test("mainnet never swings, whatever the env says", () => {
  assert.equal(loadConfig({} as never).testnetDemoSwingBps, 0);
  assert.equal(loadConfig({ NETWORK: "base", TESTNET_DEMO_SWING_BPS: "300" } as never).testnetDemoSwingBps, 0);
  const mainnet = { network: "base" as const, testnetDemoSwingBps: 300 };
  for (const now of [0, QUARTER, 2 * QUARTER, 3 * QUARTER, 1_234_567]) assert.equal(demoShiftBps(mainnet, now), 0);
  assert.equal(modeInfo("base", { NODE_ENV: "test" }).detail, "Base with real USDC. Agents trade only during US market hours.");
});

test("Base Sepolia swings by default, can be set, capped, or turned off", () => {
  assert.equal(loadConfig({ NETWORK: "base-sepolia" } as never).testnetDemoSwingBps, DEFAULT_DEMO_SWING_BPS);
  assert.equal(demoSwingFrom("base-sepolia", "150"), 150);
  assert.equal(demoSwingFrom("base-sepolia", "9000"), 500);
  assert.equal(demoSwingFrom("base-sepolia", "0"), 0);
  assert.equal(demoSwingFrom("base-sepolia", "nope"), 0);
  assert.match(modeInfo("base-sepolia", { NODE_ENV: "test" }).detail, /moved up to 2% either way/);
  assert.match(modeInfo("base-sepolia", { NODE_ENV: "test", TESTNET_DEMO_SWING_BPS: "0" }).detail, /Prices are live mainnet prices/);
});

test("the shift follows one wave per hour", () => {
  const testnet = { network: "base-sepolia" as const, testnetDemoSwingBps: 200 };
  assert.equal(demoShiftBps(testnet, 0), 0);
  assert.equal(demoShiftBps(testnet, QUARTER), 200);
  assert.equal(demoShiftBps(testnet, 3 * QUARTER), -200);
  assert.equal(demoShiftBps(testnet, DEMO_PERIOD_MS + QUARTER), 200);
  assert.equal(demoShiftBps({ ...testnet, testnetDemoSwingBps: 0 }, QUARTER), 0);
});

test("a pool 20 bps rich becomes a buy at the trough and a sell at the peak", () => {
  const published = 100;
  const real = 100.2;
  const at = (shift: number) => decide({ published, pool: shiftedPrice(real, shift), feedFresh: true, minGapBps: 100 }).kind;
  assert.equal(at(0), "refuse");
  assert.equal(at(-200), "buy");
  assert.equal(at(200), "sell");
  assert.equal(shiftedPrice(real, 0), real);
});

test("the label says it is a testnet demo, with the sign", () => {
  assert.equal(demoLabel(-150), "testnet demo: pool price moved -150 bps from mainnet. ");
  assert.equal(demoLabel(80), "testnet demo: pool price moved +80 bps from mainnet. ");
});

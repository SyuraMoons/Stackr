import assert from "node:assert/strict";
import test from "node:test";
import { BASE_CHAIN_HEX, isBaseChainId, isChainId, walletChain } from "./base.ts";
import { BASE_SEPOLIA_USDC as BASE_SEPOLIA_USDC_NETWORK } from "./network.ts";

test("recognises Base mainnet", () => {
  assert.equal(isBaseChainId(BASE_CHAIN_HEX), true);
  assert.equal(isBaseChainId("0x2105"), true);
  assert.equal(isBaseChainId("0x00002105"), true);
  assert.equal(isBaseChainId(8453), true);
  assert.equal(isBaseChainId("0x1"), false);
  assert.equal(isBaseChainId("8453"), false);
  assert.equal(isBaseChainId(null), false);
});

test("walletChain reads mainnet USDC on Base and test USDC on Base Sepolia", () => {
  const main = walletChain("base");
  assert.equal(main.id, 8453);
  assert.equal(main.usdc, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  const test = walletChain("base-sepolia");
  assert.equal(test.id, 84532);
  assert.equal(Number.parseInt(test.request.chainId, 16), 84532);
  assert.equal(test.usdc, BASE_SEPOLIA_USDC_NETWORK);
  assert.equal(isChainId("0x14a34", 84532), true);
  assert.equal(isChainId("0x2105", 84532), false);
});

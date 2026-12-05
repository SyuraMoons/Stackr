import assert from "node:assert/strict";
import test from "node:test";
import { BASE_CHAIN_HEX, isBaseChainId } from "./base.ts";

test("recognises Base mainnet", () => {
  assert.equal(isBaseChainId(BASE_CHAIN_HEX), true);
  assert.equal(isBaseChainId("0x2105"), true);
  assert.equal(isBaseChainId("0x00002105"), true);
  assert.equal(isBaseChainId(8453), true);
  assert.equal(isBaseChainId("0x1"), false);
  assert.equal(isBaseChainId("8453"), false);
  assert.equal(isBaseChainId(null), false);
});

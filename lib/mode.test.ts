import assert from "node:assert/strict";
import test from "node:test";
import { modeInfo } from "./mode";

test("each mode points at the other server, local defaults in dev", () => {
  assert.equal(modeInfo("base", { NODE_ENV: "development" }).switchUrl, "http://127.0.0.1:3001");
  assert.equal(modeInfo("base-sepolia", { NODE_ENV: "development" }).switchUrl, "http://127.0.0.1:3000");
  assert.equal(modeInfo("base-sepolia", { NODE_ENV: "development" }).label, "Testnet");
});

test("deployed: the link comes from MAINNET_URL / TESTNET_URL, or is hidden", () => {
  assert.equal(modeInfo("base", { NODE_ENV: "production" }).switchUrl, null);
  assert.equal(modeInfo("base", { NODE_ENV: "production", TESTNET_URL: "https://test.example/" }).switchUrl, "https://test.example");
});

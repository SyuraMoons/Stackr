import assert from "node:assert/strict";
import test from "node:test";
import { readSessionAddress } from "./session.ts";

const address = "0x1111111111111111111111111111111111111111";

test("reads a wallet address from the session cookie", () => {
  assert.equal(readSessionAddress(address), address);
  assert.equal(readSessionAddress(encodeURIComponent(address)), address);
  assert.equal(readSessionAddress(undefined), null);
  assert.equal(readSessionAddress("0x1234"), null);
  assert.equal(readSessionAddress("not-an-address"), null);
});

import assert from "node:assert/strict";
import test from "node:test";
import { Attribution } from "ox/erc8021";
import { builderSuffix, loadConfig } from "./config.ts";

const SUFFIX = "0x62635f66316e387874646f0b0080218021802180218021802180218021";

test("BUILDER_CODE becomes the ERC-8021 suffix", () => {
  assert.equal(loadConfig({ BUILDER_CODE: "bc_f1n8xtdo" } as never).builderCodeSuffix, SUFFIX);
  assert.deepEqual(Attribution.fromData(`0xdeadbeef${SUFFIX.slice(2)}`)?.codes, ["bc_f1n8xtdo"]);
});

test("no code, or a bad one, means no suffix", () => {
  assert.equal(builderSuffix(undefined, undefined), null);
  assert.equal(builderSuffix("bad code!", undefined), null);
  assert.equal(builderSuffix("x".repeat(40), undefined), null);
});

test("a raw suffix override is used only when it decodes", () => {
  assert.equal(builderSuffix("bc_other", SUFFIX.toUpperCase().replace("0X", "0x")), SUFFIX);
  assert.equal(builderSuffix("bc_f1n8xtdo", "0xdddddddd62635f6f72"), SUFFIX);
  assert.equal(builderSuffix(undefined, "0xdddddddd62635f6f72"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { LEGACY_ID, addWallet, parseAnnouncement, resolveProvider, walletOptions, type Eip1193 } from "./walletDiscovery";

const provider = (): Eip1193 => ({ request: async () => null });
const icon = "data:image/svg+xml;base64,PHN2Zy8+";

test("parseAnnouncement reads a well-formed EIP-6963 announcement", () => {
  const p = provider();
  const wallet = parseAnnouncement({ info: { uuid: "u", name: " MetaMask ", icon, rdns: "io.metamask" }, provider: p });
  assert.deepEqual(wallet, { id: "io.metamask", name: "MetaMask", icon, provider: p });
});

test("parseAnnouncement rejects malformed announcements", () => {
  const p = provider();
  assert.equal(parseAnnouncement(null), null);
  assert.equal(parseAnnouncement({ info: { name: "X", rdns: "x.y" }, provider: {} }), null);
  assert.equal(parseAnnouncement({ info: { name: "", rdns: "x.y" }, provider: p }), null);
  assert.equal(parseAnnouncement({ info: { name: "X", rdns: "bad id!" }, provider: p }), null);
  assert.equal(parseAnnouncement({ info: { name: "X", rdns: LEGACY_ID }, provider: p }), null);
});

test("parseAnnouncement drops icons that are not data: images", () => {
  const wallet = parseAnnouncement({ info: { name: "X", rdns: "x.y", icon: "https://evil.example/a.png" }, provider: provider() });
  assert.equal(wallet?.icon, null);
});

test("addWallet keeps one entry per wallet", () => {
  const a = { id: "io.metamask", name: "MetaMask", icon: null, provider: provider() };
  const list = addWallet([], a);
  assert.equal(addWallet(list, a), list);
  const again = { ...a, provider: provider() };
  assert.deepEqual(addWallet(list, again), [again]);
});

test("walletOptions adds window.ethereum only when no announced wallet owns it", () => {
  const meta = { id: "io.metamask", name: "MetaMask", icon: null, provider: provider() };
  assert.deepEqual(walletOptions([meta], meta.provider).map((w) => w.id), ["io.metamask"]);
  const other = provider();
  assert.deepEqual(walletOptions([meta], other).map((w) => w.id), ["io.metamask", LEGACY_ID]);
  assert.equal(walletOptions([], other)[0].name, "Browser wallet");
  assert.deepEqual(walletOptions([], null), []);
});

test("resolveProvider never swaps a saved wallet for another one", () => {
  const meta = { id: "io.metamask", name: "MetaMask", icon: null, provider: provider() };
  const legacy = provider();
  assert.equal(resolveProvider([meta], legacy, null), legacy);
  assert.equal(resolveProvider([meta], legacy, LEGACY_ID), legacy);
  assert.equal(resolveProvider([meta], legacy, "io.metamask"), meta.provider);
  assert.equal(resolveProvider([], legacy, "io.metamask"), null);
});

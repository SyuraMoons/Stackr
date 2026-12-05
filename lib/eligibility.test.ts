import test from "node:test";
import assert from "node:assert/strict";
import { countryFor, clientIp, headerCountry } from "./country.ts";
import { checkEligibility, refusalSticks, type EligibilityInput } from "./eligibility.ts";

const ok: EligibilityInput = { attestedNotUs: true, country: "ID", priorRefusal: false, production: true };

test("allows a ticked box from a known non-US country", () => {
  assert.deepEqual(checkEligibility(ok), { allowed: true });
});

test("refuses an unticked box", () => {
  assert.equal(checkEligibility({ ...ok, attestedNotUs: false }).allowed, false);
});

test("refuses the US and its territories even with the box ticked", () => {
  for (const country of ["US", "us", "PR", "GU", "VI", "AS", "MP", "UM"]) {
    assert.equal(checkEligibility({ ...ok, country }).allowed, false, country);
  }
});

test("refuses an unknown country in production and allows it on a dev machine", () => {
  assert.equal(checkEligibility({ ...ok, country: null }).allowed, false);
  assert.equal(checkEligibility({ ...ok, country: null, production: false }).allowed, true);
});

test("a prior refusal beats everything else", () => {
  assert.equal(checkEligibility({ ...ok, priorRefusal: true }).allowed, false);
});

test("only a US finding makes a refusal stick", () => {
  const us = { ...ok, country: "US" };
  assert.equal(refusalSticks(us, checkEligibility(us)), true);
  const unticked = { ...ok, attestedNotUs: false };
  assert.equal(refusalSticks(unticked, checkEligibility(unticked)), false);
  const unknown = { ...ok, country: null };
  assert.equal(refusalSticks(unknown, checkEligibility(unknown)), false);
  assert.equal(refusalSticks(ok, checkEligibility(ok)), false);
});

test("reads the country from proxy headers and ignores unknown markers", () => {
  assert.equal(headerCountry(new Headers({ "cf-ipcountry": "id" })), "ID");
  assert.equal(headerCountry(new Headers({ "x-vercel-ip-country": "US" })), "US");
  assert.equal(headerCountry(new Headers({ "cf-ipcountry": "XX" })), null);
  assert.equal(headerCountry(new Headers({ "cf-ipcountry": "T1" })), null);
  assert.equal(headerCountry(new Headers({ "cf-ipcountry": "USA" })), null);
  assert.equal(headerCountry(new Headers()), null);
});

test("finds the client IP, preferring the proxy's own header over x-forwarded-for", () => {
  assert.equal(clientIp(new Headers({ "fly-client-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" })), "1.2.3.4");
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" })), "5.6.7.8");
  assert.equal(clientIp(new Headers()), null);
});

test("falls back to a lookup of the IP only when no header gives a country", async () => {
  const lookup = (ip: string) => (ip === "5.6.7.8" ? "US" : null);
  assert.equal(await countryFor(new Headers({ "cf-ipcountry": "ID", "x-real-ip": "5.6.7.8" }), lookup), "ID");
  assert.equal(await countryFor(new Headers({ "x-real-ip": "5.6.7.8" }), lookup), "US");
  assert.equal(await countryFor(new Headers({ "x-real-ip": "1.1.1.1" }), lookup), null);
  assert.equal(await countryFor(new Headers(), lookup), null);
  const broken = () => {
    throw new Error("table missing");
  };
  assert.equal(await countryFor(new Headers({ "x-real-ip": "5.6.7.8" }), broken), null);
});

import assert from "node:assert/strict";
import test from "node:test";
import { extractFundamentals, quartersOf, type CompanyFacts } from "./facts.ts";
import { capex, companyFacts, eps, ocf, operatingIncome, QUARTERS, revenue } from "./testing.ts";

const near = (a: number | null, b: number, tol = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const price = () => 20;

test("income items give ten discrete quarters, the fourth derived as the year minus nine months", () => {
  const facts = companyFacts().facts?.["us-gaap"]?.Revenues?.units?.USD ?? [];
  const quarters = quartersOf(facts);
  assert.equal(quarters.length, 10);
  quarters.forEach((q, i) => {
    assert.equal(q.end, QUARTERS[i].end);
    near(q.val, revenue(i));
  });
});

test("cash-flow items come as year to date and are turned into quarters", () => {
  const facts = companyFacts().facts?.["us-gaap"]?.NetCashProvidedByUsedInOperatingActivities?.units?.USD ?? [];
  const quarters = quartersOf(facts);
  assert.equal(quarters.length, 10);
  quarters.forEach((q, i) => near(q.val, ocf(i)));
});

test("a fact filed twice takes the later filing", () => {
  const entries = [
    { start: "2025-01-27", end: "2025-04-27", val: 100, accn: "a", filed: "2025-05-27" },
    { start: "2025-01-27", end: "2025-04-27", val: 105, accn: "b", filed: "2025-08-30" },
  ];
  assert.equal(quartersOf(entries)[0].val, 105);
});

test("the eight figures come out of the filings", () => {
  const f = extractFundamentals(companyFacts(), price);
  assert.equal(f.periodEnd, "2025-07-27");
  near(f.revenueGrowth, revenue(9) / revenue(5) - 1);
  near(f.epsGrowth, eps(9) / eps(5) - 1);
  near(f.operatingMargin, 0.5);
  near(f.operatingMarginChange, 0);
  near(f.ocfQuarter, ocf(9));
  near(f.ocfMargin, 0.3);
  const ttmRevenue = [6, 7, 8, 9].reduce((s, i) => s + revenue(i), 0);
  const ttmOcf = [6, 7, 8, 9].reduce((s, i) => s + ocf(i), 0);
  const ttmCapex = [6, 7, 8, 9].reduce((s, i) => s + capex(i), 0);
  near(f.fcfMarginTtm, (ttmOcf - ttmCapex) / ttmRevenue);
  near(f.debtToEquity, 0.5);
  near(f.currentRatio, 2);
  assert.ok(f.accessions.length > 0);
  assert.equal(f.filedAt, "2025-08-26");
});

test("relative P/E is the current P/E over the median of earlier quarter-end P/Es", () => {
  const ttm = (end: number) => [0, 1, 2, 3].reduce((s, back) => s + eps(end - back), 0);
  const now = 20 / ttm(9);
  const history = [3, 4, 5, 6, 7, 8].map((i) => 20 / ttm(i)).sort((a, b) => a - b);
  const median = (history[2] + history[3]) / 2;
  near(extractFundamentals(companyFacts(), price).relativePe, now / median);
});

test("relative P/E is unknown with no price source", () => {
  assert.equal(extractFundamentals(companyFacts(), null).relativePe, null);
});

test("a missing concept is null, never a zero", () => {
  const facts = structuredClone(companyFacts()) as CompanyFacts;
  delete facts.facts?.["us-gaap"]?.PaymentsToAcquirePropertyPlantAndEquipment;
  delete facts.facts?.["us-gaap"]?.LongTermDebt;
  const f = extractFundamentals(facts, price);
  assert.equal(f.fcfMarginTtm, null);
  assert.equal(f.debtToEquity, null);
  assert.notEqual(f.revenueGrowth, null);
});

test("non-positive equity makes debt to equity unknown, and a non-positive prior year makes growth unknown", () => {
  const facts = structuredClone(companyFacts()) as CompanyFacts;
  const taxonomy = facts.facts?.["us-gaap"];
  if (!taxonomy?.StockholdersEquity?.units?.USD) throw new Error("fixture changed");
  taxonomy.StockholdersEquity.units.USD[0].val = -5;
  for (const entry of taxonomy.EarningsPerShareDiluted?.units?.["USD/shares"] ?? []) {
    if (entry.end === "2024-07-28") entry.val = -0.2;
  }
  const f = extractFundamentals(facts, price);
  assert.equal(f.debtToEquity, null);
  assert.equal(f.epsGrowth, null);
});

test("no revenue at all leaves every figure empty", () => {
  const f = extractFundamentals({ facts: { "us-gaap": {} } }, price);
  assert.equal(f.periodEnd, null);
  assert.equal(f.revenueGrowth, null);
  assert.deepEqual(f.accessions, []);
});

// Operating income is used above only through the margin; keep the helper referenced.
void operatingIncome;

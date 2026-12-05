/**
 * The eight fundamental figures, taken from SEC "company facts" (XBRL). Pure functions: the fetching
 * lives in edgar.ts. Every figure is null when the filings do not support it. Nothing is guessed.
 */

export type Fact = {
  start?: string;
  end: string;
  val: number;
  accn: string;
  filed: string;
};

export type CompanyFacts = {
  facts?: Record<string, Record<string, { units?: Record<string, Fact[]> }>>;
};

export type Quarter = { end: string; val: number; accn: string; filed: string };

export type Fundamentals = {
  /** End date of the latest quarter the figures describe. Null when there is no revenue quarter at all. */
  periodEnd: string | null;
  /** When that quarter's figures were filed. Filings older than 150 days block a new buy. */
  filedAt: string | null;
  revenueGrowth: number | null;
  epsGrowth: number | null;
  operatingMargin: number | null;
  /** Operating margin now minus a year ago, as a fraction (0.02 is two points). */
  operatingMarginChange: number | null;
  /** Operating cash flow of the latest quarter, in dollars. The mandatory gate reads its sign. */
  ocfQuarter: number | null;
  ocfMargin: number | null;
  fcfMarginTtm: number | null;
  debtToEquity: number | null;
  /** Current P/E over the median of the P/E at earlier quarter ends. */
  relativePe: number | null;
  currentRatio: number | null;
  /** Accession numbers of the filings the figures came from. */
  accessions: string[];
};

const DAY = 24 * 60 * 60 * 1000;

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

/** Length of a duration fact in whole months (3, 6, 9, or 12), or null for any other length. */
function monthsOf(fact: Fact): 3 | 6 | 9 | 12 | null {
  if (!fact.start) return null;
  const months = Math.round((daysBetween(fact.start, fact.end) + 1) / 30.44);
  return months === 3 || months === 6 || months === 9 || months === 12 ? months : null;
}

function candidates(facts: CompanyFacts, concepts: string[], unit: string): Fact[] {
  const taxonomy = facts.facts?.["us-gaap"] ?? {};
  let best: Fact[] = [];
  let bestEnd = "";
  for (const concept of concepts) {
    const entries = taxonomy[concept]?.units?.[unit] ?? [];
    for (const entry of entries) {
      if (typeof entry.val === "number" && entry.end > bestEnd) {
        bestEnd = entry.end;
        best = entries;
      }
    }
  }
  return best;
}

/**
 * Discrete quarters from duration facts. Income items report a standalone three months. Cash-flow
 * items report year to date, so a quarter is this year-to-date minus the one before it, and the
 * fourth quarter is the full year minus nine months. Where a fact was filed twice, the later filing wins.
 */
export function quartersOf(entries: Fact[]): Quarter[] {
  const latest = new Map<string, Fact>();
  for (const entry of entries) {
    if (typeof entry.val !== "number" || !entry.start || monthsOf(entry) === null) continue;
    const key = `${entry.start}|${entry.end}`;
    const seen = latest.get(key);
    if (!seen || entry.filed >= seen.filed) latest.set(key, entry);
  }

  const byEnd = new Map<string, Quarter>();
  const groups = new Map<string, Map<number, Fact>>();
  for (const entry of latest.values()) {
    const months = monthsOf(entry) as number;
    if (months === 3) byEnd.set(entry.end, { end: entry.end, val: entry.val, accn: entry.accn, filed: entry.filed });
    const group = groups.get(entry.start as string) ?? new Map<number, Fact>();
    group.set(months, entry);
    groups.set(entry.start as string, group);
  }
  for (const group of groups.values()) {
    for (const months of [6, 9, 12]) {
      const entry = group.get(months);
      const prior = group.get(months - 3);
      if (!entry || !prior || byEnd.has(entry.end)) continue;
      byEnd.set(entry.end, {
        end: entry.end,
        val: entry.val - prior.val,
        accn: entry.accn,
        filed: entry.filed > prior.filed ? entry.filed : prior.filed,
      });
    }
  }
  return [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
}

function at(quarters: Quarter[], end: string): Quarter | null {
  return quarters.find((q) => q.end === end) ?? null;
}

/** The quarter a year before `end`, allowing a few weeks of calendar drift. */
function yearAgo(quarters: Quarter[], end: string): Quarter | null {
  for (const q of quarters) {
    const gap = daysBetween(q.end, end);
    if (gap >= 350 && gap <= 380) return q;
  }
  return null;
}

/** Sum of the four consecutive quarters ending at `end`. Null when one is missing. */
function trailing(quarters: Quarter[], end: string): { sum: number; accns: string[] } | null {
  const upTo = quarters.filter((q) => q.end <= end).slice(-4);
  if (upTo.length < 4 || upTo[3].end !== end) return null;
  for (let i = 1; i < 4; i += 1) {
    const gap = daysBetween(upTo[i - 1].end, upTo[i].end);
    if (gap < 75 || gap > 105) return null;
  }
  return { sum: upTo.reduce((s, q) => s + q.val, 0), accns: upTo.map((q) => q.accn) };
}

function instantAt(entries: Fact[], end: string): Fact | null {
  let best: Fact | null = null;
  for (const entry of entries) {
    if (entry.end === end && typeof entry.val === "number" && (!best || entry.filed >= best.filed)) best = entry;
  }
  return best;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

const REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax"];
const EPS_DILUTED = ["EarningsPerShareDiluted"];
const OPERATING_INCOME = ["OperatingIncomeLoss"];
const OCF = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"];
const CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"];

const EMPTY: Fundamentals = {
  periodEnd: null,
  filedAt: null,
  revenueGrowth: null,
  epsGrowth: null,
  operatingMargin: null,
  operatingMarginChange: null,
  ocfQuarter: null,
  ocfMargin: null,
  fcfMarginTtm: null,
  debtToEquity: null,
  relativePe: null,
  currentRatio: null,
  accessions: [],
};

/**
 * `closeOnOrBefore` gives the underlying stock's split-adjusted close on or before a date, which is
 * what the P/E history needs. Pass null and relative P/E is unknown.
 */
export function extractFundamentals(facts: CompanyFacts, closeOnOrBefore: ((date: string) => number | null) | null): Fundamentals {
  const revenue = quartersOf(candidates(facts, REVENUE, "USD"));
  if (revenue.length === 0) return EMPTY;
  const latest = revenue[revenue.length - 1];
  const accns = new Set<string>([latest.accn]);
  const use = (q: Quarter | null): number | null => {
    if (q) accns.add(q.accn);
    return q ? q.val : null;
  };

  const priorRevenue = yearAgo(revenue, latest.end);
  const revenueGrowth = priorRevenue && priorRevenue.val > 0 ? latest.val / priorRevenue.val - 1 : null;

  const eps = quartersOf(candidates(facts, EPS_DILUTED, "USD/shares"));
  const epsNow = use(at(eps, latest.end));
  const epsPrior = (() => {
    const q = yearAgo(eps, latest.end);
    return q ? use(q) : null;
  })();
  const epsGrowth = epsNow !== null && epsPrior !== null && epsPrior > 0 ? epsNow / epsPrior - 1 : null;

  const operating = quartersOf(candidates(facts, OPERATING_INCOME, "USD"));
  const oiNow = use(at(operating, latest.end));
  const oiPrior = priorRevenue ? use(at(operating, priorRevenue.end)) : null;
  const operatingMargin = oiNow !== null && latest.val > 0 ? oiNow / latest.val : null;
  const marginPrior = oiPrior !== null && priorRevenue && priorRevenue.val > 0 ? oiPrior / priorRevenue.val : null;
  const operatingMarginChange = operatingMargin !== null && marginPrior !== null ? operatingMargin - marginPrior : null;

  const ocf = quartersOf(candidates(facts, OCF, "USD"));
  const ocfQuarter = use(at(ocf, latest.end));
  const ocfMargin = ocfQuarter !== null && latest.val > 0 ? ocfQuarter / latest.val : null;

  const capex = quartersOf(candidates(facts, CAPEX, "USD"));
  const ttmRevenue = trailing(revenue, latest.end);
  const ttmOcf = trailing(ocf, latest.end);
  const ttmCapex = trailing(capex, latest.end);
  let fcfMarginTtm: number | null = null;
  if (ttmRevenue && ttmOcf && ttmCapex && ttmRevenue.sum > 0) {
    // Capex is reported as a positive outflow.
    fcfMarginTtm = (ttmOcf.sum - Math.abs(ttmCapex.sum)) / ttmRevenue.sum;
    for (const accn of [...ttmOcf.accns, ...ttmCapex.accns]) accns.add(accn);
  }

  const equityFact = instantAt(candidates(facts, ["StockholdersEquity"], "USD"), latest.end);
  const debt = debtAt(facts, latest.end);
  const debtToEquity = equityFact && equityFact.val > 0 && debt !== null ? debt / equityFact.val : null;
  if (equityFact && debt !== null) accns.add(equityFact.accn);

  const currentAssets = instantAt(candidates(facts, ["AssetsCurrent"], "USD"), latest.end);
  const currentLiabilities = instantAt(candidates(facts, ["LiabilitiesCurrent"], "USD"), latest.end);
  const currentRatio =
    currentAssets && currentLiabilities && currentLiabilities.val > 0 ? currentAssets.val / currentLiabilities.val : null;
  if (currentRatio !== null && currentAssets) accns.add(currentAssets.accn);

  const relativePe = closeOnOrBefore ? relativePeOf(eps, latest.end, closeOnOrBefore) : null;

  return {
    periodEnd: latest.end,
    filedAt: latest.filed,
    revenueGrowth,
    epsGrowth,
    operatingMargin,
    operatingMarginChange,
    ocfQuarter,
    ocfMargin,
    fcfMarginTtm,
    debtToEquity,
    relativePe,
    currentRatio,
    accessions: [...accns],
  };
}

/** Total borrowings at a date: the all-in concept if the company tags one, else non-current plus current. Null if neither is tagged. */
function debtAt(facts: CompanyFacts, end: string): number | null {
  const total = instantAt(candidates(facts, ["LongTermDebt"], "USD"), end);
  if (total) return total.val;
  const noncurrent = instantAt(candidates(facts, ["LongTermDebtNoncurrent"], "USD"), end);
  const current = instantAt(candidates(facts, ["LongTermDebtCurrent", "ShortTermBorrowings"], "USD"), end);
  if (!noncurrent && !current) return null;
  return (noncurrent?.val ?? 0) + (current?.val ?? 0);
}

function relativePeOf(eps: Quarter[], latestEnd: string, closeOnOrBefore: (date: string) => number | null): number | null {
  const ttmNow = trailing(eps, latestEnd);
  // The price today, not at the quarter end: the question is what the stock costs now against its own history.
  const priceNow = closeOnOrBefore("9999-12-31");
  if (!ttmNow || priceNow === null || !(ttmNow.sum > 0)) return null;
  const peNow = priceNow / ttmNow.sum;

  const history: number[] = [];
  for (const q of eps.filter((candidate) => candidate.end < latestEnd).slice(-8)) {
    const ttm = trailing(eps, q.end);
    const price = closeOnOrBefore(q.end);
    if (ttm && ttm.sum > 0 && price !== null) history.push(price / ttm.sum);
  }
  if (history.length < 4) return null;
  const mid = median(history);
  return mid > 0 ? peNow / mid : null;
}

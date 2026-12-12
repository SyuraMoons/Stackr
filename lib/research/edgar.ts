import { cacheGet, cachePut } from "../db";
import type { CompanyFacts } from "./facts";

const HOUR = 60 * 60 * 1000;

export type EdgarDeps = {
  databasePath: string;
  /** SEC requires a descriptive User-Agent with a contact. Null means not configured. */
  userAgent: string | null;
  fetch?: typeof fetch;
  now?: () => number;
};

export type Filing = {
  accession: string;
  /** YYYY-MM-DD */
  filedAt: string;
  form: string;
  primaryDocument: string;
  items: string[];
};

async function secGet(url: string, deps: EdgarDeps, maxAgeMs: number): Promise<string> {
  const now = deps.now?.() ?? Date.now();
  const cached = cacheGet(deps.databasePath, url, maxAgeMs, now);
  if (cached !== null) return cached;
  if (!deps.userAgent) throw new Error("SEC_USER_AGENT is not set. SEC EDGAR needs a descriptive User-Agent with a contact.");
  const response = await (deps.fetch ?? fetch)(url, { headers: { "User-Agent": deps.userAgent, Accept: "application/json, text/html" } });
  if (!response.ok) throw new Error(`SEC returned ${response.status} for ${url}`);
  const body = await response.text();
  cachePut(deps.databasePath, url, body, now);
  return body;
}

/** Ten-digit CIK, as the XBRL endpoints want it. */
export function paddedCik(cik: string): string {
  return cik.replace(/\D/g, "").padStart(10, "0");
}

export async function loadCompanyFacts(cik: string, deps: EdgarDeps): Promise<CompanyFacts> {
  const body = await secGet(`https://data.sec.gov/api/xbrl/companyfacts/CIK${paddedCik(cik)}.json`, deps, 24 * HOUR);
  return JSON.parse(body) as CompanyFacts;
}

type Submissions = {
  filings?: {
    recent?: {
      accessionNumber?: string[];
      filingDate?: string[];
      form?: string[];
      primaryDocument?: string[];
      items?: string[];
    };
  };
};

export function parseFilings(body: Submissions): Filing[] {
  const recent = body.filings?.recent;
  if (!recent?.accessionNumber) return [];
  return recent.accessionNumber.map((accession, i) => ({
    accession,
    filedAt: recent.filingDate?.[i] ?? "",
    form: recent.form?.[i] ?? "",
    primaryDocument: recent.primaryDocument?.[i] ?? "",
    items: (recent.items?.[i] ?? "").split(",").map((item) => item.trim()).filter(Boolean),
  }));
}

export async function loadRecentFilings(cik: string, deps: EdgarDeps): Promise<Filing[]> {
  const body = await secGet(`https://data.sec.gov/submissions/CIK${paddedCik(cik)}.json`, deps, HOUR);
  return parseFilings(JSON.parse(body) as Submissions);
}

/** Items that carry no event of their own: exhibits and vote tallies. */
const NOT_AN_EVENT = new Set(["9.01", "5.07", "5.08"]);

/** 8-Ks (and amendments) filed within `days` days that report something beyond an exhibit or a vote. Newest first. */
export function recentEvents(filings: Filing[], nowMs: number, days: number): Filing[] {
  const cutoff = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return filings
    .filter((filing) => filing.form === "8-K" || filing.form === "8-K/A")
    .filter((filing) => filing.filedAt >= cutoff)
    .filter((filing) => filing.items.length === 0 || filing.items.some((item) => !NOT_AN_EVENT.has(item)))
    .sort((a, b) => b.filedAt.localeCompare(a.filedAt));
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#822[01];|&[lr]dquo;/g, '"')
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_FILING_CHARS = 12_000;

/** The primary document as plain text, cut to what a classifier needs. */
export async function loadFilingText(cik: string, filing: Filing, deps: EdgarDeps): Promise<string> {
  const folder = filing.accession.replace(/-/g, "");
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik.replace(/\D/g, ""))}/${folder}/${filing.primaryDocument}`;
  const body = await secGet(url, deps, 30 * 24 * HOUR);
  return htmlToText(body).slice(0, MAX_FILING_CHARS);
}

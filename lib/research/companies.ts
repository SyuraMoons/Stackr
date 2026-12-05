/** The company behind each tokenized stock the research agent can score. CIKs are SEC Central Index Keys. */
export type Company = { ticker: string; cik: string };

export const COMPANIES: Record<string, Company> = {
  NVDAc: { ticker: "NVDA", cik: "1045810" },
  TSLAc: { ticker: "TSLA", cik: "1318605" },
  AAPLc: { ticker: "AAPL", cik: "320193" },
};

export function companyFor(symbol: string): Company | null {
  return COMPANIES[symbol] ?? null;
}

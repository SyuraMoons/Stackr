import type { Config } from "../config";
import { realRunDeps } from "../runDeps";
import { llmConfig, memoizedReports } from "./report";
import { writeThesis } from "./llm";
import type { ResearchDeps } from "./runResearch";

/** Real dependencies for the research agent. Pass one `reports` function per tick so each name is scored once. */
export function realResearchDeps(config: Config, reports = memoizedReports(config)): ResearchDeps {
  const llm = llmConfig(config);
  return {
    ...realRunDeps(config),
    report: reports,
    thesis: llm.apiKey ? (input) => writeThesis(input, llm) : null,
  };
}

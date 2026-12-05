export type DecisionKind = "buy" | "sell" | "refuse";

export type Decision = {
  kind: DecisionKind;
  gapBps: number | null;
  reason: string;
};

export type RuleInput = {
  published: number | null;
  pool: number | null;
  feedFresh: boolean;
  minGapBps: number;
};

/**
 * Pool below the published value is a buy. Pool above it is a sell.
 * The gap has to clear the cost threshold. A missing or stale number refuses.
 */
export function decide(input: RuleInput): Decision {
  const { published, pool, feedFresh, minGapBps } = input;

  if (published === null || pool === null) {
    return { kind: "refuse", gapBps: null, reason: "missing price" };
  }
  if (!(published > 0) || !(pool > 0)) {
    return { kind: "refuse", gapBps: null, reason: "non-positive price" };
  }

  const gapBps = ((pool - published) / published) * 10_000;
  const rounded = Math.round(gapBps);

  if (!feedFresh) {
    return { kind: "refuse", gapBps: rounded, reason: "stale published value" };
  }

  if (gapBps <= -minGapBps) {
    return {
      kind: "buy",
      gapBps: rounded,
      reason: "pool is cheaper than the published value by more than the cost",
    };
  }
  if (gapBps >= minGapBps) {
    return {
      kind: "sell",
      gapBps: rounded,
      reason: "pool is richer than the published value by more than the cost",
    };
  }
  return {
    kind: "refuse",
    gapBps: rounded,
    reason: "gap is inside the cost",
  };
}

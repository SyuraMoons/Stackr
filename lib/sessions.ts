export type PauseEvent = { kind: "pause" | "resume"; at: string };

/** One stretch of trading between a resume (or the start) and the next pause. */
export type SessionInfo = {
  /** 1 for the first session with any decision, counting up. */
  number: number;
  /** The resume that opened it, or its first decision for the first stretch. */
  startedAt: string;
  /** The pause that closed it. Null while it is the current session. */
  pausedAt: string | null;
  /** True only for the newest session while the agent is not paused. */
  running: boolean;
  /** Decisions recorded in it. */
  count: number;
};

/** How many resumes happened at or before `iso`: 0 before the first resume. `resumes` is sorted. */
function stretchOf(resumes: string[], iso: string): number {
  let low = 0;
  let high = resumes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (resumes[mid] <= iso) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Splits a wallet's decisions into sessions: each resume after a pause starts a new one. Stretches with
 * no decision are skipped, so the numbers count only sessions the owner can see, from 1.
 * `times` are the decisions' recorded times; `sessionOf` maps any of them to its session number.
 */
export function buildSessions(
  times: string[],
  events: PauseEvent[],
  pausedNow: boolean,
): { sessions: SessionInfo[]; sessionOf: (iso: string) => number } {
  const sorted = [...events].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
  const resumes = sorted.filter((event) => event.kind === "resume").map((event) => event.at);
  const pauses = sorted.filter((event) => event.kind === "pause").map((event) => event.at);

  const counts = new Map<number, { count: number; first: string }>();
  for (const iso of times) {
    const stretch = stretchOf(resumes, iso);
    const seen = counts.get(stretch);
    if (!seen) counts.set(stretch, { count: 1, first: iso });
    else {
      seen.count += 1;
      if (iso < seen.first) seen.first = iso;
    }
  }

  const stretches = [...counts.keys()].sort((left, right) => left - right);
  const numberOf = new Map<number, number>();
  const sessions: SessionInfo[] = stretches.map((stretch, index) => {
    numberOf.set(stretch, index + 1);
    const { count, first } = counts.get(stretch)!;
    const startedAt = stretch === 0 ? first : resumes[stretch - 1];
    const nextResume = resumes[stretch] ?? null;
    // The pause that closed this stretch: the last one before the next resume, after its start.
    const closing = pauses.filter((at) => at >= startedAt && (nextResume === null || at <= nextResume)).at(-1) ?? null;
    const newest = index === stretches.length - 1 && nextResume === null;
    return {
      number: index + 1,
      startedAt,
      pausedAt: closing,
      running: newest && !pausedNow,
      count,
    };
  });

  return { sessions, sessionOf: (iso) => numberOf.get(stretchOf(resumes, iso)) ?? 0 };
}

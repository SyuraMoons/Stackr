import { formatGap, gapProgress, gapStatus } from "@/lib/format";
import type { DecisionRow } from "@/lib/types";
import { StockTag } from "@/components/stock-icons";

export function GapMeter({
  symbol,
  row,
  minGapBps,
}: {
  symbol: string;
  row: DecisionRow | null;
  minGapBps: number;
}) {
  const progress = gapProgress(row?.gapBps ?? null, minGapBps);
  const status = gapStatus(row, minGapBps);
  const above = status === "Above threshold";
  return (
    <li className="meter-row">
      <span className="meter-name">
        <StockTag symbol={symbol} />
      </span>
      <span
        className="meter"
        role="meter"
        aria-label={`${symbol} gap against ${minGapBps} bps threshold`}
        aria-valuemin={0}
        aria-valuemax={minGapBps}
        aria-valuenow={progress === null ? 0 : Math.round(progress * minGapBps)}
        aria-valuetext={status}
      >
        <span className={above ? "meter-fill hit" : "meter-fill"} style={{ width: `${(progress ?? 0) * 100}%` }} />
      </span>
      <span className="meter-text num">
        {row && row.gapBps !== null ? `${formatGap(row.gapBps)} of ${minGapBps}` : "No gap"}
      </span>
      <span className="meter-status">{status}</span>
    </li>
  );
}

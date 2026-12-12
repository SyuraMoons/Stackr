// Stackr's mascot: the ruined arch from the landing page, walking on its two pillars, drawn in halftone dots.
// A green candle grows from the crack in its top. Each letter below is one dot:
// S stone, B base, C candle, E eye (eyes are solid squares so they stay readable when the dots blur).
const GRID = [
  "......C.....",
  ".....CCC....",
  ".....CCC....",
  ".SSS..C.SSS.",
  "SSSSSSSSSSSS",
  ".SSESSSSESS.",
  ".SSESSSSESS.",
  "SSSSSSSSSSSS",
  ".SSSS..SSSS.",
  ".SSS....SSS.",
  ".SS......SS.",
  ".SS......SS.",
  "BBB......BBB",
];

export const MARK_WIDTH = GRID[0].length;
export const MARK_HEIGHT = GRID.length;

function cells(letter: string) {
  return GRID.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === letter ? [{ x, y }] : [])));
}

const dots = (letter: string) => cells(letter).map(({ x, y }) => `M${x + 0.5} ${y + 0.12}a.38 .38 0 1 0 .001 0z`).join("");

// Computed once: the mark never changes at runtime.
const PATHS = {
  stone: dots("S"),
  base: dots("B"),
  candle: dots("C"),
  eye: cells("E").map(({ x, y }) => `M${x} ${y}h1v1h-1z`).join(""),
};

/**
 * The mascot as inline SVG. Colours come from CSS custom properties so each place can tune them:
 * --mark-stone, --mark-base, --mark-candle, --mark-eye. Defaults suit the ink background.
 * Decorative by default (next to the wordmark); pass a label when it stands alone.
 */
export function StackrMark({ size = 28, label, className }: { size?: number; label?: string; className?: string }) {
  const width = (size * MARK_WIDTH) / MARK_HEIGHT;
  return (
    <svg
      className={className ? `stackr-mark ${className}` : "stackr-mark"}
      viewBox={`0 0 ${MARK_WIDTH} ${MARK_HEIGHT}`}
      width={width}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path fill="var(--mark-stone, #c9d4e8)" d={PATHS.stone} />
      <path fill="var(--mark-base, #5a6a88)" d={PATHS.base} />
      <path className="stackr-mark-candle" fill="var(--mark-candle, #7bd8a0)" d={PATHS.candle} />
      <path fill="var(--mark-eye, #ffffff)" d={PATHS.eye} shapeRendering="crispEdges" />
    </svg>
  );
}

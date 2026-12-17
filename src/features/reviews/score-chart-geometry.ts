// Pure geometry for the score-history chart: where each month sits, and which
// months are joined by a line. No React and no DOM, so it is easy to test.
//
// The rule that matters: a line only joins months that are NEXT TO EACH OTHER
// and both reviewed. A month without a review has no point and breaks the line,
// so a gap can never read as a score (and never as a zero).
import type { HistoryPoint } from "@/features/reviews/performance-history";
import type { MonthKey } from "@/types/performance";

export const CHART = {
  /** Width of the drawing in SVG units. The element is shown at 100% width, never narrower than this. */
  width: 560,
  height: 240,
  left: 36,
  right: 16,
  top: 16,
  bottom: 44,
  /** The score scale is fixed: scores run from 1 to 5. */
  min: 1,
  max: 5,
} as const;

const plotWidth = CHART.width - CHART.left - CHART.right;
const plotHeight = CHART.height - CHART.top - CHART.bottom;

/** Vertical position of a value on the 1 to 5 scale (higher values sit higher). */
export function yFor(value: number): number {
  const clamped = Math.min(CHART.max, Math.max(CHART.min, value));
  return CHART.top + plotHeight * (1 - (clamped - CHART.min) / (CHART.max - CHART.min));
}

/** Horizontal position of month `index` of `count`, evenly spaced and centred in its slot. */
export function xFor(index: number, count: number): number {
  if (count <= 0) return CHART.left;
  return CHART.left + (plotWidth / count) * (index + 0.5);
}

/** Y of the baseline, where months without a score are marked. */
export const BASELINE_Y = CHART.top + plotHeight;

export type ChartDot = { month: MonthKey; x: number; y: number; value: number };
export type ChartMarker = { month: MonthKey; x: number; status: "missing" | "pending" };
export type ChartGeometry = {
  dots: ChartDot[];
  /** One path per run of two or more adjacent reviewed months. */
  segments: string[];
  /** Months with no review, marked on the baseline. */
  markers: ChartMarker[];
  /** X of every month, oldest first, for axis labels and the slots. */
  slots: Array<{ month: MonthKey; x: number }>;
  ticks: Array<{ value: number; y: number }>;
};

/** Lays out the points, oldest month first. */
export function buildChartGeometry(points: readonly HistoryPoint[]): ChartGeometry {
  const count = points.length;
  const dots: ChartDot[] = [];
  const markers: ChartMarker[] = [];
  const segments: string[] = [];
  let run: ChartDot[] = [];

  const closeRun = () => {
    if (run.length >= 2) {
      segments.push(run.map((dot, i) => `${i === 0 ? "M" : "L"}${dot.x.toFixed(1)} ${dot.y.toFixed(1)}`).join(" "));
    }
    run = [];
  };

  points.forEach((point, index) => {
    const x = xFor(index, count);
    if (point.status === "reviewed" && point.overall !== null) {
      const dot = { month: point.month, x, y: yFor(point.overall), value: point.overall };
      dots.push(dot);
      run.push(dot);
    } else {
      closeRun();
      markers.push({ month: point.month, x, status: point.status === "pending" ? "pending" : "missing" });
    }
  });
  closeRun();

  return {
    dots,
    segments,
    markers,
    slots: points.map((point, index) => ({ month: point.month, x: xFor(index, count) })),
    ticks: [1, 2, 3, 4, 5].map((value) => ({ value, y: yFor(value) })),
  };
}

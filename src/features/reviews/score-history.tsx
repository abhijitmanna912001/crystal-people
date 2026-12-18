import { useId } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { Card } from "@/components/ui/card";
import { formatChangeText } from "@/features/reviews/change-text";
import { formatMonth, formatMonthShort } from "@/features/reviews/months";
import { type Change, type HistoryPoint } from "@/features/reviews/performance-history";
import {
  BASELINE_Y,
  CHART,
  buildChartGeometry,
} from "@/features/reviews/score-chart-geometry";
import { CRITERIA, CRITERION_LABELS, type MonthKey } from "@/types/performance";

type ScoreHistoryProps = {
  /** Every month of the employee's window, oldest first (from `buildScoreHistory`). */
  points: readonly HistoryPoint[];
  /** The newest review's overall change, or `null` with no reviews. */
  change: { month: MonthKey; change: Change } | null;
};

/** "Jan", "Feb"... from the short month label. */
const shortLabel = (month: MonthKey) => formatMonthShort(month).slice(0, 3);

const STATUS_TEXT = { reviewed: "Reviewed", pending: "Pending", missing: "No review" } as const;

/**
 * The employee's overall monthly average across their review months, as a line
 * chart drawn on the server (no chart library, no client JavaScript), plus the
 * same data as a table.
 *
 * Months without a review have no point: the line breaks there, and the month
 * is marked on the baseline with a hollow cross (no review) or a hollow diamond
 * (the current period, still pending). Nothing is ever drawn as a zero.
 *
 * On narrow screens the drawing keeps its size and scrolls sideways inside its
 * own focusable region, so month labels stay readable.
 */
export function ScoreHistory({ points, change }: ScoreHistoryProps) {
  const headingId = useId();
  const titleId = useId();
  const descId = useId();
  const reviewedCount = points.filter((p) => p.status === "reviewed").length;

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-base font-semibold">
        Score history
      </h2>
      {reviewedCount === 0 ? (
        <Card className="shadow-card">
          <EmptyState
            title="No scores yet"
            description="Your monthly scores will appear here once your manager has completed a review."
          />
        </Card>
      ) : (
        <Card className="gap-4 px-4 shadow-card">
          <ChangeSummary change={change} />
          <ChartFigure points={points} titleId={titleId} descId={descId} reviewedCount={reviewedCount} />
          <Legend />
          <DataTable points={points} />
        </Card>
      )}
    </section>
  );
}

function ChangeSummary({ change }: { change: ScoreHistoryProps["change"] }) {
  if (!change) return null;
  return (
    <p className="text-sm">
      <span className="font-medium">{formatMonth(change.month)}: </span>
      <span className="text-muted-foreground">{formatChangeText(change.change, "overall average")}</span>
    </p>
  );
}

function ChartFigure({
  points,
  titleId,
  descId,
  reviewedCount,
}: {
  points: readonly HistoryPoint[];
  titleId: string;
  descId: string;
  reviewedCount: number;
}) {
  const g = buildChartGeometry(points);
  const gaps = points.length - reviewedCount;
  return (
    // A scrollable region must be reachable by keyboard, and it needs a name.
    <div
      role="group"
      aria-label="Score history chart. On a narrow screen it scrolls sideways."
      tabIndex={0}
      className="-mx-1 overflow-x-auto rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <svg
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
        viewBox={`0 0 ${CHART.width} ${CHART.height}`}
        className="h-auto w-full"
        style={{ minWidth: CHART.width }}
        data-testid="score-history-chart"
      >
        <title id={titleId}>Overall average score by month, out of 5</title>
        <desc id={descId}>
          {`${reviewedCount} of ${points.length} months have a review.${
            gaps > 0
              ? ` ${gaps} ${gaps === 1 ? "month has" : "months have"} no review and ${gaps === 1 ? "is" : "are"} marked, not scored.`
              : ""
          } The full figures are in the table below the chart.`}
        </desc>

        {/* Scale: 1 to 5 */}
        {g.ticks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={CHART.left}
              x2={CHART.width - CHART.right}
              y1={tick.y}
              y2={tick.y}
              className="stroke-border"
              strokeWidth={1}
            />
            <text x={CHART.left - 8} y={tick.y + 4} textAnchor="end" fontSize={12} className="fill-muted-foreground">
              {tick.value}
            </text>
          </g>
        ))}

        {/* Months without a review: a faint band, and a marker on the baseline. */}
        {g.markers.map((marker) => (
          <g key={marker.month} data-status={marker.status} data-month={marker.month}>
            <line
              x1={marker.x}
              x2={marker.x}
              y1={CHART.top}
              y2={BASELINE_Y}
              className="stroke-border"
              strokeWidth={1}
              strokeDasharray="3 4"
            />
            {marker.status === "pending" ? (
              <rect
                x={marker.x - 5}
                y={BASELINE_Y - 5}
                width={10}
                height={10}
                transform={`rotate(45 ${marker.x} ${BASELINE_Y})`}
                className="fill-card stroke-primary"
                strokeWidth={2}
              />
            ) : (
              <>
                <circle cx={marker.x} cy={BASELINE_Y} r={7} className="fill-card stroke-muted-foreground" strokeWidth={1.5} />
                <path
                  d={`M${marker.x - 3} ${BASELINE_Y - 3} L${marker.x + 3} ${BASELINE_Y + 3} M${marker.x + 3} ${BASELINE_Y - 3} L${marker.x - 3} ${BASELINE_Y + 3}`}
                  className="stroke-muted-foreground"
                  strokeWidth={1.5}
                  fill="none"
                />
              </>
            )}
          </g>
        ))}

        {/* Lines only join adjacent reviewed months. */}
        {g.segments.map((d) => (
          <path key={d} d={d} data-segment="" fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" />
        ))}

        {g.dots.map((dot) => (
          <g key={dot.month} data-status="reviewed" data-month={dot.month}>
            <circle cx={dot.x} cy={dot.y} r={5} className="fill-primary stroke-card" strokeWidth={2} />
            <text x={dot.x} y={dot.y - 10} textAnchor="middle" fontSize={11} className="fill-foreground">
              {dot.value.toFixed(1)}
            </text>
          </g>
        ))}

        {/* Month labels. The year is added to the first month and to every January. */}
        {g.slots.map((slot, index) => {
          const label = shortLabel(slot.month);
          const showYear = index === 0 || label === "Jan";
          return (
            <text key={slot.month} x={slot.x} y={CHART.height - 24} textAnchor="middle" fontSize={12} className="fill-muted-foreground">
              {label}
              {showYear ? (
                <tspan x={slot.x} dy={14} fontSize={11}>
                  {slot.month.slice(0, 4)}
                </tspan>
              ) : null}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" aria-label="Chart key">
      <li className="flex items-center gap-1.5">
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
          <circle cx="6" cy="6" r="5" className="fill-primary" />
        </svg>
        Reviewed month
      </li>
      <li className="flex items-center gap-1.5">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
          <circle cx="7" cy="7" r="6" className="fill-card stroke-muted-foreground" strokeWidth="1.5" />
          <path d="M4 4 L10 10 M10 4 L4 10" className="stroke-muted-foreground" strokeWidth="1.5" />
        </svg>
        No review (not scored)
      </li>
      <li className="flex items-center gap-1.5">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
          <rect x="3" y="3" width="8" height="8" transform="rotate(45 7 7)" className="fill-card stroke-primary" strokeWidth="2" />
        </svg>
        Pending (current period)
      </li>
    </ul>
  );
}

/** The chart's numbers as a real table, for screen readers and anyone who prefers figures. */
function DataTable({ points }: { points: readonly HistoryPoint[] }) {
  return (
    <details className="group text-sm">
      <summary className="min-h-10 w-fit cursor-pointer rounded-lg py-2 font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        Show the chart data as a table
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <caption className="sr-only">Monthly scores, out of 5. A month with no review has no scores.</caption>
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-3 font-medium">Month</th>
              <th scope="col" className="py-2 pr-3 font-medium">Status</th>
              <th scope="col" className="py-2 pr-3 font-medium">Overall average</th>
              {CRITERIA.map((criterion) => (
                <th key={criterion} scope="col" className="py-2 pr-3 font-medium">
                  {CRITERION_LABELS[criterion]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map((point) => (
              <tr key={point.month} className="border-b last:border-0" data-status={point.status}>
                <th scope="row" className="py-2 pr-3 font-medium">{formatMonth(point.month)}</th>
                <td className="py-2 pr-3">{STATUS_TEXT[point.status]}</td>
                <td className="py-2 pr-3 tabular-nums">
                  {point.overall === null ? <span className="text-muted-foreground">No review</span> : point.overall.toFixed(1)}
                </td>
                {CRITERIA.map((criterion) => (
                  <td key={criterion} className="py-2 pr-3 tabular-nums">
                    {point.scores ? point.scores[criterion] : <span className="text-muted-foreground">No review</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

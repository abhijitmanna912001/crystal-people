import { ClockIcon } from "lucide-react";
import { useId } from "react";

import { Card } from "@/components/ui/card";
import { formatChangeText } from "@/features/reviews/change-text";
import { formatMonth, formatMonthShort } from "@/features/reviews/months";
import type { CriterionPerformance as CriterionStats } from "@/features/reviews/performance-history";
import { CRITERION_LABELS } from "@/types/performance";

// Shading only helps: every cell also shows its number. The project defines no
// score bands, so the shade is a plain scale from 1 to 5, not good or bad.
const SHADE = ["bg-primary/10", "bg-primary/20", "bg-primary/35", "bg-primary/50", "bg-primary/65"] as const;

/**
 * One card per criterion: the average, the newest score with its neutral change
 * from the previous month, and a strip with one cell per month of the window.
 * A month without a review is a hatched, dashed cell and is read out as "no
 * review". It is never a zero and is not part of any average.
 */
export function CriterionPerformance({ criteria }: { criteria: readonly CriterionStats[] }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-base font-semibold">
        Criterion performance
      </h2>
      <div className="grid gap-4 xl:grid-cols-3">
        {criteria.map((stats) => (
          <CriterionCard key={stats.criterion} stats={stats} />
        ))}
      </div>
    </section>
  );
}

function CriterionCard({ stats }: { stats: CriterionStats }) {
  const labelId = useId();
  const label = CRITERION_LABELS[stats.criterion];
  return (
    <Card role="group" aria-labelledby={labelId} className="gap-3 px-4 shadow-card" data-criterion={stats.criterion}>
      <div>
        <h3 id={labelId} className="text-sm font-medium text-muted-foreground">
          {label}
        </h3>
        <p className="text-3xl font-semibold tracking-tight tabular-nums">
          {stats.average === null ? (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">No data</span>
            </>
          ) : (
            stats.average.toFixed(1)
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {stats.average === null ? "No reviews yet" : "Average, out of 5"}
        </p>
      </div>

      {stats.latest ? (
        <div className="text-sm">
          <p>
            <span className="font-medium tabular-nums">{stats.latest.score} / 5</span>{" "}
            <span className="text-muted-foreground">in {formatMonth(stats.latest.month)}</span>
          </p>
          {stats.change ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{formatChangeText(stats.change, label)}</p>
          ) : null}
        </div>
      ) : null}

      <ol
        aria-label={`${label} by month`}
        className="mt-auto grid gap-1"
        style={{ gridTemplateColumns: `repeat(${Math.max(stats.months.length, 1)}, minmax(0, 1fr))` }}
      >
        {stats.months.map((cell) => {
          const long = formatMonth(cell.month);
          const readout =
            cell.score !== null
              ? `${long}: ${cell.score} out of 5`
              : cell.status === "pending"
                ? `${long}: review pending`
                : `${long}: no review`;
          return (
            <li key={cell.month} data-status={cell.status} className="flex min-w-0 flex-col items-center gap-0.5">
              <span className="sr-only">{readout}</span>
              <span
                aria-hidden="true"
                className={
                  cell.score !== null
                    ? `flex h-7 w-full items-center justify-center rounded text-xs font-medium tabular-nums ${SHADE[cell.score - 1]}`
                    : cell.status === "pending"
                      ? "flex h-7 w-full items-center justify-center rounded border border-dashed border-primary text-primary"
                      : "flex h-7 w-full items-center justify-center rounded border border-dashed border-muted-foreground/50 bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--border)_3px_5px)] text-muted-foreground"
                }
              >
                {cell.score !== null ? cell.score : cell.status === "pending" ? <ClockIcon className="size-3" /> : null}
              </span>
              <span aria-hidden="true" className="text-[10px] leading-none text-muted-foreground">
                {formatMonthShort(cell.month).slice(0, 1)}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

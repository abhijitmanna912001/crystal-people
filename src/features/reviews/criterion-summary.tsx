import { EmptyState } from "@/components/shared/empty-state";
import { Card } from "@/components/ui/card";
import {
  CRITERIA,
  CRITERION_LABELS,
  type Criterion,
} from "@/types/performance";

type CriterionSummaryProps = {
  /** Average per criterion for the period, or `null` when there are no reviews. */
  averages: Record<Criterion, number> | null;
  /** Human-readable period, for example "December 2026". */
  periodLabel: string;
  reviewCount: number;
  headingId: string;
};

const SCALE_MAX = 5;

/**
 * Three CSS bars on a 0 to 5 scale. The values are also written as text and
 * the bars are decorative (aria-hidden). Bars use one neutral colour: the
 * project has no score rubric, so no value is shown as good or bad.
 */
export function CriterionSummary({
  averages,
  periodLabel,
  reviewCount,
  headingId,
}: CriterionSummaryProps) {
  return (
    <Card className="gap-4 px-4 shadow-card">
      <div>
        <h2 id={headingId} className="text-base font-semibold">
          Team average by criterion ({periodLabel})
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {averages
            ? `From ${reviewCount} ${reviewCount === 1 ? "review" : "reviews"} submitted for ${periodLabel}. Scale 1 to ${SCALE_MAX}.`
            : `Reviews for ${periodLabel} will appear here.`}
        </p>
      </div>

      {averages ? (
        <ul className="flex flex-col gap-3">
          {CRITERIA.map((criterion) => {
            const value = averages[criterion];
            return (
              <li key={criterion} className="grid grid-cols-[7.5rem_1fr_2rem] items-center gap-3">
                <span className="text-sm">{CRITERION_LABELS[criterion]}</span>
                <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${(value / SCALE_MAX) * 100}%` }}
                  />
                </span>
                <span className="text-right text-sm font-medium tabular-nums">
                  {value.toFixed(1)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={`No reviews for ${periodLabel} yet`} />
      )}
    </Card>
  );
}

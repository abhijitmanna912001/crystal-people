import { PencilIcon, PlusIcon } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CriterionScoreList } from "@/features/reviews/criterion-score-list";
import { formatMonth } from "@/features/reviews/months";
import type { ReviewTimelineEntry } from "@/features/reviews/review-history";
import { reviewHref } from "@/features/reviews/review-links";
import { ReviewMonthBadge } from "@/features/reviews/review-month-badge";
import { reviewAverage } from "@/features/reviews/scoring";
import { cn } from "@/lib/utils";
import type { MonthKey } from "@/types/performance";

type ReviewTimelineProps = {
  /** Newest first, from `buildReviewTimeline`. */
  entries: readonly ReviewTimelineEntry[];
  employeeId: string;
  /** Months whose review was created or edited in this demo session. */
  demoMonths: ReadonlySet<MonthKey>;
  /** Id of the heading that names the list. */
  labelledBy: string;
};

/**
 * Month-by-month history. Reviewed months show scores and feedback. Pending
 * and Missing months show no score at all (never a zero). With no review at
 * all the list is replaced by an empty state.
 */
export function ReviewTimeline({ entries, employeeId, demoMonths, labelledBy }: ReviewTimelineProps) {
  if (!entries.some((entry) => entry.status === "reviewed")) {
    return (
      <Card className="shadow-card">
        <EmptyState
          title="No reviews yet"
          description="No monthly review has been recorded for this employee. Create the first one from the review actions above."
        />
      </Card>
    );
  }

  return (
    <ol aria-labelledby={labelledBy} className="flex flex-col gap-3">
      {entries.map((entry) => (
        <ReviewTimelineItem
          key={entry.month}
          entry={entry}
          employeeId={employeeId}
          isDemoChange={demoMonths.has(entry.month)}
        />
      ))}
    </ol>
  );
}

function ReviewTimelineItem({
  entry,
  employeeId,
  isDemoChange,
}: {
  entry: ReviewTimelineEntry;
  employeeId: string;
  isDemoChange: boolean;
}) {
  const label = formatMonth(entry.month);
  const reviewed = entry.status === "reviewed";

  return (
    <li>
      <Card className="gap-3 px-4 shadow-card" data-status={entry.status}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 className="text-base font-semibold">{label}</h3>
          <ReviewMonthBadge status={entry.status} />
          {isDemoChange ? <Badge variant="outline">Demo change</Badge> : null}
          {/* prefetch off: each employee page links to up to 12 form routes. */}
          <Link
            href={reviewHref(employeeId, entry.month)}
            prefetch={false}
            className={cn(
              buttonVariants({
                variant: entry.status === "pending" ? "default" : "outline",
              }),
              "ml-auto",
            )}
          >
            {reviewed ? (
              <PencilIcon aria-hidden="true" data-icon="inline-start" />
            ) : (
              <PlusIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {reviewed ? "Edit review" : "Create review"}{" "}
            <span className="sr-only">for {label}</span>
          </Link>
        </div>

        {entry.status === "reviewed" ? (
          <>
            <p className="text-sm">
              <span className="font-medium tabular-nums">
                Overall {reviewAverage(entry.review.scores).toFixed(1)}
              </span>{" "}
              <span className="text-muted-foreground">out of 5</span>
            </p>
            <CriterionScoreList scores={entry.review.scores} />
            <div>
              <p className="text-xs text-muted-foreground">Manager feedback</p>
              <p className="mt-0.5 max-w-prose text-sm whitespace-pre-line">
                {entry.review.feedback}
              </p>
            </div>
          </>
        ) : entry.status === "pending" ? (
          <p className="text-sm text-muted-foreground">
            No review yet. {label} is the current review period.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            No review was recorded for this month. Averages ignore it, and it does not count as a
            score of zero.
          </p>
        )}
      </Card>
    </li>
  );
}

"use client";

import { CheckCircle2Icon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatMonth } from "@/features/reviews/months";
import { PerformanceOverview } from "@/features/reviews/performance-overview";
import { buildEmployeeOverview, buildReviewTimeline } from "@/features/reviews/review-history";
import { employeeHref, reviewHref, type SavedReview } from "@/features/reviews/review-links";
import { getReviewableMonths, type ReviewWindowConfig } from "@/features/reviews/review-rules";
import { savedHeadline } from "@/features/reviews/review-save";
import { ReviewStatusBadge } from "@/features/reviews/review-status-badge";
import { ReviewTimeline } from "@/features/reviews/review-timeline";
import { cn } from "@/lib/utils";
import type { MonthKey, Review } from "@/types/performance";

type EmployeeReviewsPanelProps = {
  employeeId: string;
  /** Only used to work out which months can be reviewed. */
  startMonth: MonthKey;
  /** This employee's reviews, read on the server for this request. */
  reviews: readonly Review[];
  /** The review period (from the database). Its last month is the "current" one. */
  window: ReviewWindowConfig;
  /** Set when the manager has just saved a review (read from the URL, validated on the server). */
  saved: SavedReview | null;
};

/**
 * The review half of the employee page: overview, current-period action and
 * month-by-month history. A Client Component only so the confirmation can be
 * dismissed. It receives the review data, the review period and the start
 * month, never the employee's profile.
 */
export function EmployeeReviewsPanel({
  employeeId,
  startMonth,
  reviews,
  window,
  saved,
}: EmployeeReviewsPanelProps) {
  const router = useRouter();
  const actionsId = useId();
  const historyId = useId();

  const timeline = useMemo(
    () => buildReviewTimeline({ id: employeeId, startMonth }, reviews, window),
    [employeeId, startMonth, reviews, window],
  );
  // "N of M months" counts the months that can be reviewed. The timeline can
  // also list a review outside that window, so its length is not the right M.
  const monthsInScope = getReviewableMonths({ startMonth }, window).length;
  const overview = useMemo(
    () => buildEmployeeOverview(reviews, monthsInScope),
    [reviews, monthsInScope],
  );

  const period = window.referenceMonth;
  const periodLabel = formatMonth(period);
  const current = timeline.find((entry) => entry.month === period);

  return (
    <div className="flex flex-col gap-6">
      {saved ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl bg-success px-4 py-3 text-sm text-success-foreground"
        >
          <p className="flex items-start gap-2">
            <CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="font-medium">{savedHeadline(saved)}</span>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss message"
            // The confirmation lives in the URL, so dismissing it means removing it from there.
            onClick={() => router.replace(employeeHref(employeeId), { scroll: false })}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <PerformanceOverview overview={overview} />

      {current ? (
        <section aria-labelledby={actionsId}>
          <h2 id={actionsId} className="mb-3 text-base font-semibold">
            Review actions
          </h2>
          <Card className="gap-3 px-4 shadow-card sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-sm">
                Current review period: <span className="font-medium">{periodLabel}</span>
              </p>
              <ReviewStatusBadge status={current.status === "reviewed" ? "completed" : "pending"} />
            </div>
            <Link
              href={reviewHref(employeeId, period)}
              prefetch={false}
              className={cn(
                buttonVariants({ variant: current.status === "reviewed" ? "outline" : "default" }),
                "w-full sm:w-auto",
              )}
            >
              {current.status === "reviewed" ? (
                <PencilIcon aria-hidden="true" data-icon="inline-start" />
              ) : (
                <PlusIcon aria-hidden="true" data-icon="inline-start" />
              )}
              {current.status === "reviewed"
                ? `Edit ${periodLabel} review`
                : `Create review for ${periodLabel}`}
            </Link>
          </Card>
        </section>
      ) : null}

      <section>
        <h2 id={historyId} className="mb-3 text-base font-semibold">
          Monthly review history
        </h2>
        <ReviewTimeline
          entries={timeline}
          employeeId={employeeId}
          labelledBy={historyId}
        />
      </section>
    </div>
  );
}

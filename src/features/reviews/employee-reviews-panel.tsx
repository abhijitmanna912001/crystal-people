"use client";

import { CheckCircle2Icon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useId, useMemo } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DemoChangesNotice } from "@/features/reviews/demo-changes-notice";
import { DEMO_MEMORY_NOTICE, savedHeadline } from "@/features/reviews/demo-messages";
import { formatMonth } from "@/features/reviews/months";
import { PerformanceOverview } from "@/features/reviews/performance-overview";
import { buildEmployeeOverview, buildReviewTimeline } from "@/features/reviews/review-history";
import { reviewHref } from "@/features/reviews/review-links";
import {
  DEFAULT_REVIEW_WINDOW,
  getReviewableMonths,
  mergeReviews,
} from "@/features/reviews/review-rules";
import { useReviewSession } from "@/features/reviews/review-session";
import { ReviewStatusBadge } from "@/features/reviews/review-status-badge";
import { ReviewTimeline } from "@/features/reviews/review-timeline";
import { cn } from "@/lib/utils";
import type { MonthKey, Review } from "@/types/performance";

type EmployeeReviewsPanelProps = {
  employeeId: string;
  /** Only used to work out which months can be reviewed. */
  startMonth: MonthKey;
  /** The synthetic reviews for this employee. Session changes are merged over them. */
  baseReviews: readonly Review[];
};

/**
 * The review half of the employee page: overview, current-period action and
 * month-by-month history. It is a Client Component because it merges the
 * session overlay over `baseReviews`, so a review created or edited elsewhere
 * in the manager area shows up without a reload. It receives only the review
 * data and the start month, never the employee's profile.
 */
export function EmployeeReviewsPanel({
  employeeId,
  startMonth,
  baseReviews,
}: EmployeeReviewsPanelProps) {
  const { overlayReviews, lastSaved, clearLastSaved } = useReviewSession();
  const actionsId = useId();
  const historyId = useId();

  // The session clears this message when you leave the page, so it shows once.
  const saved = lastSaved && lastSaved.employeeId === employeeId ? lastSaved : null;

  const { reviews, demoMonths } = useMemo(() => {
    const own = overlayReviews.filter((review) => review.employeeId === employeeId);
    return {
      reviews: mergeReviews(baseReviews, own),
      demoMonths: new Set<MonthKey>(own.map((review) => review.month)),
    };
  }, [baseReviews, overlayReviews, employeeId]);

  const timeline = useMemo(
    () => buildReviewTimeline({ id: employeeId, startMonth }, reviews),
    [employeeId, startMonth, reviews],
  );
  // "N of M months" counts the months that can be reviewed. The timeline can
  // also list a review outside that window, so its length is not the right M.
  const monthsInScope = getReviewableMonths({ startMonth }).length;
  const overview = useMemo(
    () => buildEmployeeOverview(reviews, monthsInScope),
    [reviews, monthsInScope],
  );

  const period = DEFAULT_REVIEW_WINDOW.referenceMonth;
  const periodLabel = formatMonth(period);
  const current = timeline.find((entry) => entry.month === period);

  return (
    <div className="flex flex-col gap-6">
      <DemoChangesNotice />

      {saved ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl bg-success px-4 py-3 text-sm text-success-foreground"
        >
          <p className="flex items-start gap-2">
            <CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="font-medium">{savedHeadline(saved.mode, saved.month)}</span>{" "}
              {DEMO_MEMORY_NOTICE}
            </span>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss message"
            onClick={clearLastSaved}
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
          demoMonths={demoMonths}
          labelledBy={historyId}
        />
      </section>
    </div>
  );
}

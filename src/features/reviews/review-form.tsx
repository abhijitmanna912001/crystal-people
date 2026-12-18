"use client";

import { CircleAlertIcon, InfoIcon } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveReview } from "@/features/reviews/actions";
import { formatMonth } from "@/features/reviews/months";
import { employeeHref } from "@/features/reviews/review-links";
import { SAVE_MESSAGES, type SaveReviewFailure } from "@/features/reviews/review-save";
import { ScoreField } from "@/features/reviews/score-field";
import {
  FEEDBACK_MAX_LENGTH,
  firstInvalidField,
  validateFeedback,
  validateReview,
  validateScore,
  type ReviewFormErrors,
  type ReviewFormField,
  type ReviewFormValues,
} from "@/features/reviews/validate-review";
import { cn } from "@/lib/utils";
import { CRITERIA, type Criterion, type MonthKey, type Review } from "@/types/performance";

type ReviewFormProps = {
  employeeId: string;
  /** Shown in the heading. The rest of the profile stays on the server. */
  employeeName: string;
  month: MonthKey;
  /** This month's review as the server just read it, or `null` when there is none. */
  baseReview: Review | null;
};

type Mode = "create" | "edit";

const EMPTY_VALUES: ReviewFormValues = {
  outputQuality: "",
  attendance: "",
  teamwork: "",
  feedback: "",
};

/**
 * The create / edit form for one employee and month. The month comes from the
 * URL and is shown read-only, so a duplicate or invalid month can not be
 * typed. Saving calls the `saveReview` Server Action, which checks everything
 * again (who is saving, the values, the month) and writes to the database; on
 * success it redirects to the employee page.
 *
 * Next.js keeps a route mounted but hidden after you leave it, with its state,
 * so the form body is rebuilt (fresh state from the current review) in two
 * situations:
 *   1. the route is hidden, so coming back never shows an old draft; and
 *   2. the server's version of this month's review changes (it was saved, here
 *      or by someone else), so the form never holds values for a review that no
 *      longer matches the database.
 * Case 2 is skipped once the manager has started typing, choosing or saving
 * ("engaged"). That keeps a draft safe from a change made elsewhere (see the
 * duplicate handling in `handleSubmit`) and means a save never rebuilds the
 * form it came from.
 */
export function ReviewForm(props: ReviewFormProps) {
  const { baseReview } = props;
  const signature = reviewSignature(baseReview);

  const [round, setRound] = useState(0);
  const [engaged, setEngaged] = useState(false);
  const [seenSignature, setSeenSignature] = useState(signature);

  // Adjusting this component's own state while rendering is React's pattern for
  // state derived from props. It also runs while the route is hidden, because a
  // hidden tree still re-renders (at low priority) when its props change.
  if (signature !== seenSignature) {
    setSeenSignature(signature);
    if (!engaged) setRound((current) => current + 1);
  }

  useEffect(
    () => () => {
      setRound((current) => current + 1);
      setEngaged(false);
    },
    [],
  );

  return <ReviewFormBody key={round} {...props} onEngage={() => setEngaged(true)} />;
}

/** Changes whenever the stored review does. Used only to notice that it changed. */
function reviewSignature(review: Review | null): string {
  if (!review) return "none";
  const { scores } = review;
  return [review.id, scores.outputQuality, scores.attendance, scores.teamwork, review.feedback].join("|");
}

function valuesFrom(review: Review | null): ReviewFormValues {
  if (!review) return EMPTY_VALUES;
  return {
    outputQuality: String(review.scores.outputQuality),
    attendance: String(review.scores.attendance),
    teamwork: String(review.scores.teamwork),
    feedback: review.feedback,
  };
}

/** `errors` with one field's message set, or removed when `message` is undefined. */
function withFieldError(
  errors: ReviewFormErrors,
  field: ReviewFormField,
  message: string | undefined,
): ReviewFormErrors {
  const { [field]: _removed, ...rest } = errors;
  void _removed;
  return message ? { ...rest, [field]: message } : rest;
}

type ReviewFormBodyProps = ReviewFormProps & {
  /** Tells `ReviewForm` the manager has started using this form instance. */
  onEngage: () => void;
};

function ReviewFormBody({
  employeeId,
  employeeName,
  month,
  baseReview,
  onEngage,
}: ReviewFormBodyProps) {
  const id = useId();
  const monthLabel = formatMonth(month);
  const detailHref = employeeHref(employeeId);

  // Create or edit is decided when the form opens, from what the server found.
  const [mode, setMode] = useState<Mode>(baseReview ? "edit" : "create");
  const [values, setValues] = useState<ReviewFormValues>(() => valuesFrom(baseReview));
  const [errors, setErrors] = useState<ReviewFormErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [focusRequest, setFocusRequest] = useState<{ field: ReviewFormField; count: number } | null>(
    null,
  );

  const fieldRefs = useRef<Partial<Record<ReviewFormField, HTMLElement | null>>>({});

  useEffect(() => {
    if (focusRequest) fieldRefs.current[focusRequest.field]?.focus();
  }, [focusRequest]);

  function focusField(field: ReviewFormField) {
    setFocusRequest((current) => ({ field, count: (current?.count ?? 0) + 1 }));
  }

  function handleScoreChange(criterion: Criterion, value: string) {
    onEngage();
    setValues((current) => ({ ...current, [criterion]: value }));
    // Once a field shows an error, re-check it as the user changes it.
    if (errors[criterion]) {
      setErrors((current) => withFieldError(current, criterion, validateScore(criterion, value)));
    }
  }

  function handleFeedbackChange(value: string) {
    onEngage();
    setValues((current) => ({ ...current, feedback: value }));
    if (errors.feedback) {
      setErrors((current) => withFieldError(current, "feedback", validateFeedback(value)));
    }
  }

  /** Shows why the server did not save. A save that worked never returns: it redirects. */
  function showFailure(failure: SaveReviewFailure) {
    switch (failure.error) {
      case "invalid": {
        // The server's own validation found something the browser's did not.
        const found = failure.fieldErrors ?? {};
        setErrors(found);
        const first = firstInvalidField(found);
        if (first) focusField(first);
        else setNotice(failure.message);
        return;
      }
      case "duplicate":
        // A review for this month appeared after the form opened. Nothing was
        // added; the form becomes an edit of that review.
        setMode("edit");
        setNotice(
          `A review for ${monthLabel} already exists, so nothing was added twice. You are now editing that review: saving replaces its scores and feedback.`,
        );
        return;
      case "not-found":
        setNotice(
          mode === "edit"
            ? `The review for ${monthLabel} could not be found. Go back to the employee page and try again.`
            : failure.message,
        );
        return;
      default:
        setNotice(failure.message);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const result = validateReview(values);
    if (!result.ok) {
      setErrors(result.errors);
      const first = firstInvalidField(result.errors);
      if (first) focusField(first);
      return;
    }
    setErrors({});
    setNotice(null);
    onEngage(); // the save changes the server's review: do not rebuild this form for it

    startSaving(async () => {
      try {
        const failure = await saveReview({ mode, employeeId, month, values });
        showFailure(failure);
      } catch (error) {
        // A save that worked REDIRECTS, and Next.js delivers that to the caller as
        // a rejection with its redirect error. Let it through so the framework can
        // navigate; treating it as a failure would show an error after every save.
        unstable_rethrow(error);
        setNotice(SAVE_MESSAGES.unavailable);
      }
    });
  }

  const errorCount = Object.keys(errors).length;
  const trimmedLength = values.feedback.trim().length;
  const overLimit = trimmedLength > FEEDBACK_MAX_LENGTH;
  const scaleId = `${id}-scale`;
  const feedbackId = `${id}-feedback`;
  const counterId = `${id}-feedback-count`;
  const feedbackErrorId = `${id}-feedback-error`;

  return (
    <>
      <PageHeader
        title={mode === "create" ? "Create review" : "Edit review"}
        description={`${employeeName} · ${monthLabel}`}
      />

      <form
        noValidate
        aria-label="Monthly review form"
        onSubmit={handleSubmit}
        aria-busy={saving ? true : undefined}
        className="max-w-2xl"
      >
        <Card className="gap-6 px-4 shadow-card md:px-6">
          {errorCount > 0 ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm"
            >
              <p className="flex items-center gap-2 font-medium text-destructive">
                <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
                {errorCount === 1
                  ? "Fix 1 problem before saving:"
                  : `Fix ${errorCount} problems before saving:`}
              </p>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-9">
                {([...CRITERIA, "feedback"] as const)
                  .filter((field) => errors[field])
                  .map((field) => (
                    <li key={field}>
                      <a
                        href={`#${field === "feedback" ? feedbackId : `${id}-${field}`}`}
                        className="underline underline-offset-2"
                        onClick={(event) => {
                          event.preventDefault();
                          focusField(field);
                        }}
                      >
                        {errors[field]}
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {notice ? (
            <p
              role="status"
              className="flex items-start gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm text-accent-foreground"
            >
              <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{notice}</span>
            </p>
          ) : null}

          <div>
            <p className="text-sm font-medium">Review month</p>
            <p className="mt-1 text-base font-semibold" data-testid="review-month">
              {monthLabel}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              The month is set by the page you opened. To review a different month, go back to the
              employee&apos;s history.
            </p>
          </div>

          <p id={scaleId} className="-mb-2 text-sm text-muted-foreground">
            Score each criterion from 1 (lowest) to 5 (highest).
          </p>

          {CRITERIA.map((criterion) => (
            <ScoreField
              key={criterion}
              criterion={criterion}
              idPrefix={id}
              value={values[criterion]}
              error={errors[criterion]}
              onChange={handleScoreChange}
              describedBy={scaleId}
              firstOptionRef={(element) => {
                fieldRefs.current[criterion] = element;
              }}
            />
          ))}

          <div className="flex flex-col gap-2">
            <Label htmlFor={feedbackId}>Manager feedback</Label>
            <Textarea
              id={feedbackId}
              ref={(element) => {
                fieldRefs.current.feedback = element;
              }}
              rows={6}
              value={values.feedback}
              onChange={(event) => handleFeedbackChange(event.target.value)}
              aria-required="true"
              aria-invalid={errors.feedback ? true : undefined}
              aria-describedby={[counterId, errors.feedback ? feedbackErrorId : undefined]
                .filter(Boolean)
                .join(" ")}
            />
            <p
              id={counterId}
              className={cn("text-xs", overLimit ? "text-destructive" : "text-muted-foreground")}
            >
              {trimmedLength.toLocaleString("en-US")} / {FEEDBACK_MAX_LENGTH.toLocaleString("en-US")}{" "}
              characters
            </p>
            {errors.feedback ? (
              <p id={feedbackErrorId} className="flex items-start gap-1.5 text-sm text-destructive">
                <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>{errors.feedback}</span>
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button type="submit" size="lg" disabled={saving} className="w-full sm:w-auto">
              {saving ? "Saving…" : mode === "create" ? "Create review" : "Save changes"}
            </Button>
            <Link
              href={detailHref}
              className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full sm:w-auto")}
            >
              Cancel
            </Link>
          </div>
        </Card>
      </form>
    </>
  );
}

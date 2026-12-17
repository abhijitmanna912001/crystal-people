import { CircleAlertIcon } from "lucide-react";
import type { Ref } from "react";

import { cn } from "@/lib/utils";
import { CRITERION_LABELS, type Criterion } from "@/types/performance";

const OPTIONS = ["1", "2", "3", "4", "5"] as const;

type ScoreFieldProps = {
  criterion: Criterion;
  /** The selected score ("1" to "5"), or "" when none is selected. */
  value: string;
  /** Validation message, shown under the options. */
  error?: string;
  onChange: (criterion: Criterion, value: string) => void;
  /** Ref for the first option, so the form can move focus here after a failed save. */
  firstOptionRef?: Ref<HTMLInputElement>;
  /** Id of text that applies to every score field, for example the scale explanation. */
  describedBy?: string;
  /** Prefix that keeps ids unique when the form is on the page more than once. */
  idPrefix: string;
};

/**
 * One 1-5 score as native radio inputs inside a fieldset with a legend. The
 * browser supplies the keyboard behaviour: Tab moves into and out of the
 * group, arrow keys change the selection. The radios are visually replaced by
 * numbered buttons, but stay in the accessibility tree, so the group is
 * announced as "<criterion>, radio group" and each option as its number.
 */
export function ScoreField({
  criterion,
  value,
  error,
  onChange,
  firstOptionRef,
  describedBy,
  idPrefix,
}: ScoreFieldProps) {
  const errorId = `${idPrefix}-${criterion}-error`;
  const describedByIds = [describedBy, error ? errorId : undefined].filter(Boolean).join(" ");

  return (
    <fieldset
      role="radiogroup"
      aria-required="true"
      aria-invalid={error ? true : undefined}
      aria-describedby={describedByIds || undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <legend className="mb-2 text-sm font-medium">{CRITERION_LABELS[criterion]}</legend>
      <div className="grid grid-cols-5 gap-2">
        {OPTIONS.map((option, index) => (
          <label key={option} className="relative block cursor-pointer">
            <input
              type="radio"
              name={`${idPrefix}-${criterion}`}
              value={option}
              checked={value === option}
              onChange={() => onChange(criterion, option)}
              // The first option carries the field's id, which the form's error summary links to.
              id={index === 0 ? `${idPrefix}-${criterion}` : undefined}
              ref={index === 0 ? firstOptionRef : undefined}
              className="peer sr-only"
            />
            <span
              className={cn(
                "flex h-11 items-center justify-center rounded-lg border bg-background text-base font-medium tabular-nums transition-colors",
                "hover:bg-muted peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground",
                "peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                error ? "border-destructive" : "border-input",
              )}
            >
              {option}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 text-sm text-destructive">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

"use client";

import { InfoIcon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DEMO_MEMORY_NOTICE, demoChangesSummary } from "@/features/reviews/demo-messages";
import { useReviewSession } from "@/features/reviews/review-session";

/**
 * Appears only while the session has created or edited reviews. It says the
 * changes are temporary and offers the reset. Renders nothing otherwise.
 */
export function DemoChangesNotice() {
  const { changeCount, resetDemoChanges } = useReviewSession();
  if (changeCount === 0) return null;

  function reset() {
    resetDemoChanges();
    // The button disappears with the notice, so move focus somewhere real
    // instead of letting it fall back to the page body.
    document.getElementById("main-content")?.focus();
  }

  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-xl bg-accent px-4 py-3 text-sm text-accent-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-start gap-2">
        <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-medium">{demoChangesSummary(changeCount)}</span> {DEMO_MEMORY_NOTICE}
        </span>
      </p>
      <Button type="button" variant="outline" className="shrink-0" onClick={reset}>
        <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
        Reset demo changes
      </Button>
    </div>
  );
}

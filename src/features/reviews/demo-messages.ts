// Wording for the demo-only review changes. Plain strings (no "use client"),
// so Server and Client Components can share them.

import { formatMonth } from "@/features/reviews/months";
import type { MonthKey } from "@/types/performance";

/** Says where saved changes live, and for how long. Shown wherever a change is made or reported. */
export const DEMO_MEMORY_NOTICE =
  "Demo only: saved changes are kept in this app's in-memory state. They are not stored in a database or in your browser, and they are lost when you reload the page or leave the manager area, for example by switching to the employee view.";

export type SaveMode = "created" | "edited";

/** Headline for the confirmation shown after a review is saved. */
export function savedHeadline(mode: SaveMode, month: MonthKey): string {
  return `Review for ${formatMonth(month)} ${mode === "created" ? "created" : "updated"}.`;
}

/** Summary of the session's changes, for the notice with the reset action. */
export function demoChangesSummary(count: number): string {
  return `${count} demo ${count === 1 ? "change" : "changes"} in this session.`;
}

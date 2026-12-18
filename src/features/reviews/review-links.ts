import { isMonthKey } from "@/features/reviews/months";
import type { MonthKey } from "@/types/performance";

/** The employee's detail page. */
export function employeeHref(employeeId: string): string {
  return `/manager/employees/${employeeId}`;
}

/** The create/edit route for one employee and month. */
export function reviewHref(employeeId: string, month: MonthKey): string {
  return `${employeeHref(employeeId)}/review/${month}`;
}

/** What a save reports back to the employee page. */
export type SavedReview = { mode: "created" | "edited"; month: MonthKey };

/**
 * Where a successful save sends the manager: the employee page, with the
 * outcome in the URL so the server renders the confirmation. The URL carries a
 * word and a month only (no names, scores or feedback).
 */
export function savedHref(employeeId: string, saved: SavedReview): string {
  return `${employeeHref(employeeId)}?saved=${saved.mode}&month=${saved.month}`;
}

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Reads the confirmation back out of the URL. The URL is untrusted, so only the
 * two known words and a well-formed month are accepted; anything else is
 * ignored and shows nothing.
 */
export function parseSavedParams(searchParams: SearchParams): SavedReview | null {
  const { saved, month } = searchParams;
  if (saved !== "created" && saved !== "edited") return null;
  if (typeof month !== "string" || !isMonthKey(month)) return null;
  return { mode: saved, month };
}

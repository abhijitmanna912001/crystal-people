import "server-only";

import { cache } from "react";

import { isMonthKey } from "@/features/reviews/months";
import { requireEmployee, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryError } from "@/lib/supabase/query-error";
import { isUuid } from "@/lib/uuid";
import type { MonthKey, Review } from "@/types/performance";

import { toReview, toReviewSummary, toReviewWindowConfig } from "./mappers";
import { monthKeyToDate } from "./month-dates";
import type { ReviewWindowConfig } from "./review-rules";

// Reads reviews as the signed-in user, so Postgres RLS decides what comes back:
// a manager sees every review, an employee only their own. See
// features/employees/queries.ts for the rules these share (role check on top of
// RLS, no service key, no `use cache`).

const REVIEW_COLUMNS = "id, employee_id, review_month, output_quality, attendance, teamwork, feedback";

/** The Data API returns at most this many rows (`max_rows` in supabase/config.toml). */
const MAX_ROWS = 1000;

/** The first and last reviewable month. Any signed-in user may read it. */
export const getReviewWindow = cache(async (): Promise<ReviewWindowConfig> => {
  await requireEmployee();
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("review_settings")
    .select("period_start, reference_month")
    .maybeSingle();
  if (error) throw queryError("load the review period", error);
  if (!data) throw new Error("The review period is not configured.");

  return toReviewWindowConfig(data);
});

/**
 * Every review of every employee, for the dashboard. Managers only. The
 * feedback text is NOT read (the dashboard never shows it), so it never
 * reaches the page.
 */
export const listTeamReviews = cache(async (): Promise<Review[]> => {
  await requireRole("manager");
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("performance_reviews")
    .select("id, employee_id, review_month, output_quality, attendance, teamwork")
    .order("employee_id")
    .order("review_month")
    .limit(MAX_ROWS);
  if (error) throw queryError("load the reviews", error);
  // A full page means rows may have been cut off, and silently wrong averages are worse than an error.
  if (data.length >= MAX_ROWS) throw new Error("There are too many reviews to show on one dashboard.");

  return data.map(toReviewSummary);
});

/** One employee's reviews, oldest month first, with feedback. RLS limits what the caller sees. */
export const getReviewsForEmployee = cache(async (employeeId: string): Promise<Review[]> => {
  await requireEmployee();
  if (!isUuid(employeeId)) return [];
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("performance_reviews")
    .select(REVIEW_COLUMNS)
    .eq("employee_id", employeeId)
    .order("review_month");
  if (error) throw queryError("load the reviews", error);

  return data.map(toReview);
});

/**
 * The signed-in EMPLOYEE's own reviews, oldest month first, with feedback, for
 * their dashboard. Takes no id: who is asking is read from the session, and the
 * query filters on it. RLS enforces the same rule independently, so even a
 * mistake here could not return another employee's rows.
 */
export const getMyReviews = cache(async (): Promise<Review[]> => {
  const me = await requireRole("employee");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("performance_reviews")
    .select(REVIEW_COLUMNS)
    .eq("employee_id", me.id)
    .order("review_month")
    .limit(MAX_ROWS);
  if (error) throw queryError("load your reviews", error);
  return data.map(toReview);
});

/** One employee's review for one month, or `null`. */
export const getReview = cache(async (employeeId: string, month: MonthKey): Promise<Review | null> => {
  await requireEmployee();
  if (!isUuid(employeeId) || !isMonthKey(month)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("performance_reviews")
    .select(REVIEW_COLUMNS)
    .eq("employee_id", employeeId)
    .eq("review_month", monthKeyToDate(month))
    .maybeSingle();
  if (error) throw queryError("load the review", error);

  return data ? toReview(data) : null;
});

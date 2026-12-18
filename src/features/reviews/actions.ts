"use server";

// Creating and editing a monthly review.
//
// A Server Action is a public POST endpoint: anyone can call it with any
// arguments, whatever the UI looks like. So this action
//   1. verifies who is calling, from the session, before it reads the input;
//   2. requires the MANAGER role, read from the employees table, never from
//      anything the browser sent (the input has no user or role field at all);
//   3. re-validates everything the form already checked (shape, scores,
//      feedback, month, and the employee's review window);
//   4. writes with the user's own Supabase client, so Postgres RLS and the
//      database triggers have the final say. reviewer_id is never sent: the
//      database derives it from the signed-in user.
//
// On success it revalidates the pages that show reviews and redirects to the
// employee page, so the manager lands on freshly rendered data. Only failures
// return. `redirect()` throws, so it is always called outside a try/catch.
//
// A "use server" file may only export async functions: types and messages live
// in ./review-save.

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { getEmployee } from "@/features/employees/queries";
import { isMonthKey } from "@/features/reviews/months";
import { getCurrentEmployee } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/uuid";
import type { TablesInsert } from "@/types/database";
import type { MonthKey } from "@/types/performance";

import { toReviewInsert, toReviewUpdate } from "./mappers";
import { monthKeyToDate } from "./month-dates";
import { getReviewWindow } from "./queries";
import { employeeHref, savedHref } from "./review-links";
import { validateReviewMonth } from "./review-rules";
import {
  saveFailure,
  type SaveReviewFailure,
  type SaveReviewInput,
  type SaveReviewMode,
} from "./review-save";
import { validateReview, type ReviewFormValues } from "./validate-review";

const SCORE_FIELDS = ["outputQuality", "attendance", "teamwork"] as const;

type ParsedInput = { mode: SaveReviewMode; employeeId: string; month: MonthKey; values: ReviewFormValues };

/** Checks what the argument REALLY is. TypeScript's types do not exist on the network. */
function parseInput(input: unknown): ParsedInput | null {
  if (typeof input !== "object" || input === null) return null;
  const { mode, employeeId, month, values } = input as Record<string, unknown>;

  if (mode !== "create" && mode !== "edit") return null;
  if (!isUuid(employeeId)) return null;
  if (typeof month !== "string" || !isMonthKey(month)) return null;
  if (typeof values !== "object" || values === null) return null;

  const fields = values as Record<string, unknown>;
  if (typeof fields.feedback !== "string") return null;
  for (const field of SCORE_FIELDS) if (typeof fields[field] !== "string") return null;

  // Rebuilt from the four known fields, so nothing extra is carried any further.
  return {
    mode,
    employeeId,
    month,
    values: {
      outputQuality: fields.outputQuality as string,
      attendance: fields.attendance as string,
      teamwork: fields.teamwork as string,
      feedback: fields.feedback,
    },
  };
}

/** Maps a Postgres error code to a failure. Only the code is looked at, never the message. */
function failureForDatabaseError(code: string | undefined): SaveReviewFailure {
  switch (code) {
    case "23505": // unique violation: one review per employee and month
      return saveFailure("duplicate");
    case "23514": // check violation, or the review-window trigger
    case "23503": // foreign key: the employee vanished
      return saveFailure("invalid-month");
    case "42501": // row-level security or a missing privilege
      return saveFailure("forbidden");
    default:
      return saveFailure("unavailable");
  }
}

/**
 * The review row without `reviewer_id`. The database fills that column from the
 * signed-in user (the review_guards migration), which is why the generated
 * insert type, where the column is required, does not fit. This is the only
 * place that bridges the two, and it never adds a reviewer.
 */
function asInsertRow(columns: ReturnType<typeof toReviewInsert>): TablesInsert<"performance_reviews"> {
  return columns as unknown as TablesInsert<"performance_reviews">;
}

/**
 * Creates or edits one review. Returns only when nothing was saved; a save
 * redirects to the employee page with a confirmation.
 */
export async function saveReview(input: SaveReviewInput): Promise<SaveReviewFailure> {
  // 1. Who is asking? Read from the session, not from the input.
  let actor: Awaited<ReturnType<typeof getCurrentEmployee>>;
  try {
    actor = await getCurrentEmployee();
  } catch (error) {
    unstable_rethrow(error);
    return saveFailure("unavailable");
  }
  if (!actor) return saveFailure("unauthenticated");
  if (actor.role !== "manager") return saveFailure("forbidden");

  // 2. What are they asking for?
  const parsed = parseInput(input);
  if (!parsed) return saveFailure("invalid-request");

  const checked = validateReview(parsed.values);
  if (!checked.ok) return saveFailure("invalid", checked.errors);

  // 3. Is that month allowed for this employee?
  let employee: Awaited<ReturnType<typeof getEmployee>>;
  let window: Awaited<ReturnType<typeof getReviewWindow>>;
  try {
    [employee, window] = await Promise.all([getEmployee(parsed.employeeId), getReviewWindow()]);
  } catch (error) {
    unstable_rethrow(error);
    return saveFailure("unavailable");
  }
  if (!employee) return saveFailure("not-found");
  if (!validateReviewMonth(parsed.month, employee, window).ok) return saveFailure("invalid-month");

  // 4. Write, as the user. RLS and the database triggers decide independently.
  let failure: SaveReviewFailure | null = null;
  try {
    const supabase = await createClient();

    if (parsed.mode === "create") {
      const { error } = await supabase
        .from("performance_reviews")
        .insert(asInsertRow(toReviewInsert({ employeeId: employee.id, month: parsed.month, content: checked.value })));
      if (error) failure = failureForDatabaseError(error.code);
    } else {
      const { data, error } = await supabase
        .from("performance_reviews")
        .update(toReviewUpdate(checked.value))
        .eq("employee_id", employee.id)
        .eq("review_month", monthKeyToDate(parsed.month))
        .select("id");
      if (error) failure = failureForDatabaseError(error.code);
      else if (data.length === 0) failure = saveFailure("not-found");
    }
  } catch (error) {
    unstable_rethrow(error);
    failure = saveFailure("unavailable");
  }
  if (failure) {
    console.error(`Review not saved (${failure.error}).`);
    return failure;
  }

  // 5. Fresh data for everything that shows reviews, then the confirmation.
  revalidatePath("/manager");
  revalidatePath(employeeHref(employee.id));
  revalidatePath("/manager/employees/[employeeId]/review/[month]", "page");
  // The reviewed employee's own dashboard shows this review too.
  revalidatePath("/employee");
  redirect(savedHref(employee.id, { mode: parsed.mode === "create" ? "created" : "edited", month: parsed.month }));
}

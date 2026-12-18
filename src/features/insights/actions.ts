"use server";

// Asking the Edge Function for an AI insight draft.
//
// A Server Action is a public POST endpoint: anyone can call it with any
// arguments, whatever the UI looks like. So this action
//   1. verifies who is calling, from the session, before it reads the input;
//   2. requires the MANAGER role, read from the employees table, never from
//      anything the browser sent (the input has no user, role or token field);
//   3. re-validates the employee id and checks the employee exists and is
//      visible to this manager (RLS), so it never forwards an id it has not seen;
//   4. calls the generate-insight Edge Function AS THE SIGNED-IN USER:
//      supabase-js attaches the user's own access token and the publishable key.
//      This file never reads, holds, logs or returns a token. There is no
//      service-role key and no OpenAI key anywhere in Next.js: those exist only
//      in the Edge Function's runtime;
//   5. reads the reply with the shared contract (_shared/generate-contract.ts) and
//      turns it into fixed, safe text. A provider message, a stack trace or review
//      text can not come out of here.
//
// The Edge Function re-checks the caller, the role and the target itself, and it
// owns the caching, cooldown, daily cap, duplicate-run protection and the rest.
// This action adds none of those and bypasses none of them.
//
// Repeated clicks: the button is disabled while a request runs, Next.js sends
// one Server Action at a time per browser, and the Edge Function allows only one
// run per employee and answers 409 for a second. Leaving the page does not stop
// a run that has started; the finished draft appears when the page is next shown.
//
// The same file holds the three actions that act on a draft the manager is
// reading: saveInsightDraft, approveInsight and rejectInsight. They follow the
// same rules, plus:
//   * the input is tiny and carries NO status, approver, employee or timestamp:
//     the new status comes from WHICH action was called, the approver from the
//     session (the database stamps both, and the time);
//   * approving and rejecting need `confirm: true`, the UI's second step;
//   * edited text goes through the shared validator, and the evidence is compared
//     with the saved draft, so a request that changes it is refused here AND by
//     the database guard behind it;
//   * the write is one UPDATE as the signed-in user, restricted to a row that is
//     still a draft, so a stale page can not act on an insight that has moved on;
//   * the database has the final say: approval re-checks the source reviews inside
//     its own transaction (hash and stale flag), and supersedes the previously
//     approved insight in the same statement.
//
// A "use server" file may only export async functions: types and messages live
// in ./generation and ./editing.

import { evidencePreserved } from "@insight-shared/evidence.ts";
import { parseGenerateReply, type GenerateReply } from "@insight-shared/generate-contract.ts";
import { INVOKE_TIMEOUT_MS } from "@insight-shared/generation-limits.ts";
import type { InsightContent } from "@insight-shared/insight-schema.ts";
import { validateInsightContent } from "@insight-shared/insight-validate.ts";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { getEmployee } from "@/features/employees/queries";
import { employeeHref } from "@/features/reviews/review-links";
import { getCurrentEmployee } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/uuid";
import type { Json } from "@/types/database";

import {
  describeIssues,
  EDIT_SUCCESS,
  editFailure,
  type ApproveInsightInput,
  type EditInsightFailure,
  type EditInsightResult,
  type RejectInsightInput,
  type SaveInsightInput,
} from "./editing";
import {
  GENERATE_MESSAGES,
  generateFailure,
  type GenerateInsightInput,
  type GenerateInsightResult,
} from "./generation";
import { getInsightById, type InsightRow } from "./queries";

// How long this request waits for the Edge Function is INVOKE_TIMEOUT_MS
// (generation-limits.ts). The function finishes all its work, including its
// database cleanup, well inside it, so its answer arrives first; this only stops
// a hung connection. It is deliberately shorter than the page's `maxDuration`, so
// this code, not the platform, ends the wait and can show a proper message.

/** Checks what the argument REALLY is. TypeScript's types do not exist on the network. */
function parseInput(input: unknown): { employeeId: string } | null {
  if (typeof input !== "object" || input === null) return null;
  const { employeeId } = input as Record<string, unknown>;
  if (!isUuid(employeeId)) return null;
  // Rebuilt from the one known field, so nothing extra is carried any further.
  return { employeeId: employeeId.toLowerCase() };
}

/** Reads the JSON body of an error response, or `null`. Never throws. */
async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * How a request that never produced a Response failed, from the NAME of the error
 * only (never its message, which can hold a URL). supabase-js wraps whatever fetch
 * threw in a FunctionsFetchError and keeps it in `context`. This request passes no
 * signal of its own, so an AbortError / TimeoutError is the INVOKE_TIMEOUT_MS abort.
 * A TypeError is how fetch reports a network failure. Anything else stays "other".
 */
function classifyFetchFailure(error: unknown): "aborted" | "network" | "other" | null {
  if ((error as { name?: unknown } | null)?.name !== "FunctionsFetchError") return null;
  const cause = (error as { context?: unknown }).context;
  const name = typeof cause === "object" && cause !== null ? (cause as { name?: unknown }).name : undefined;
  if (name === "AbortError" || name === "TimeoutError") return "aborted";
  if (name === "TypeError") return "network";
  return "other";
}
/**
 * Generates (or finds) an AI insight draft for one employee. On success the
 * employee page is revalidated, so the draft appears without a manual reload.
 */
export async function generateInsight(input: GenerateInsightInput): Promise<GenerateInsightResult> {
  // 1. Who is asking? Read from the session, not from the input.
  let actor: Awaited<ReturnType<typeof getCurrentEmployee>>;
  try {
    actor = await getCurrentEmployee();
  } catch (error) {
    unstable_rethrow(error);
    return generateFailure("unavailable");
  }
  if (!actor) return generateFailure("unauthenticated");
  if (actor.role !== "manager") return generateFailure("forbidden");

  // 2. What are they asking for?
  const parsed = parseInput(input);
  if (!parsed) return generateFailure("invalid_request");

  // 3. Does that employee exist, and may this manager see them?
  let employee: Awaited<ReturnType<typeof getEmployee>>;
  try {
    employee = await getEmployee(parsed.employeeId);
  } catch (error) {
    unstable_rethrow(error);
    return generateFailure("unavailable");
  }
  if (!employee) return generateFailure("not_found");

  // 4. Ask the Edge Function, as this user.
  let reply: GenerateReply;
  let fetchFailure: ReturnType<typeof classifyFetchFailure> = null;
  try {
    const supabase = await createClient();
    const { data, error, response } = await supabase.functions.invoke("generate-insight", {
      body: { employeeId: employee.id },
      timeout: INVOKE_TIMEOUT_MS,
    });

    if (!error) {
      reply = parseGenerateReply(response?.status ?? 0, data);
    } else {
      // An HTTP error from the function carries its Response, which is parsed.
      // A fetch failure (timeout, abort, network) has no Response; it is classified
      // separately by the cause's name, for the log only. A relay error, or any
      // other error without a usable HTTP Response, stays an unexpected reply
      // (a relay error's Response is not a contract reply, so parsing rejects it).
      const context = (error as { context?: unknown }).context;
      fetchFailure = classifyFetchFailure(error);
      reply = context instanceof Response ? parseGenerateReply(context.status, await readBody(context)) : { kind: "bad_reply" };
      // The platform's own JWT check answers 401 in its own format.
      if (reply.kind === "bad_reply" && context instanceof Response && context.status === 401) {
        reply = { kind: "error", code: "unauthenticated", reason: null, retryAfterSeconds: null };
      }
    }
  } catch (error) {
    unstable_rethrow(error);
    console.error("Insight not generated (the function could not be reached).");
    return generateFailure("unavailable");
  }

  // 5. Fixed text for every outcome.
  if (reply.kind === "bad_reply") {
    if (fetchFailure === "aborted") console.error("Insight not generated (the request timed out or was aborted).");
    else if (fetchFailure === "network") console.error("Insight not generated (network failure).");
    else if (fetchFailure === "other") console.error("Insight not generated (the request could not be sent).");
    else console.error("Insight not generated (unexpected reply).");
    return generateFailure("unavailable");
  }
  if (reply.kind === "error") {
    // The code only: no message, no body, no ids.
    console.error(`Insight not generated (${reply.code}).`);
    return generateFailure(reply.code, reply.reason, reply.retryAfterSeconds);
  }

  // 6. A draft exists (new or found): refresh the page that shows it.
  revalidatePath(employeeHref(employee.id));
  revalidatePath("/manager/employees/[employeeId]", "page");
  return { ok: true, kind: reply.kind, message: GENERATE_MESSAGES[reply.kind] };
}

// ===========================================================================
// Editing, approving and rejecting a draft
// ===========================================================================

/** The database's short error code, if it is one; never the message. */
function safeCode(code: unknown): string {
  return typeof code === "string" && /^[A-Za-z0-9_]{1,16}$/.test(code) ? code : "unknown";
}

/** Who is asking: a signed-in manager, from the session, or the failure to return. */
async function managerOnly(): Promise<{ ok: true } | { ok: false; failure: EditInsightFailure }> {
  let actor: Awaited<ReturnType<typeof getCurrentEmployee>>;
  try {
    actor = await getCurrentEmployee();
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, failure: editFailure("unavailable") };
  }
  if (!actor) return { ok: false, failure: editFailure("unauthenticated") };
  if (actor.role !== "manager") return { ok: false, failure: editFailure("forbidden") };
  return { ok: true };
}

/** The insight, if it exists, this manager can see it, and it is still a draft. */
async function loadDraft(
  insightId: string,
): Promise<{ ok: true; row: InsightRow; saved: InsightContent } | { ok: false; failure: EditInsightFailure }> {
  let row: InsightRow | null;
  try {
    row = await getInsightById(insightId);
  } catch (error) {
    unstable_rethrow(error);
    return { ok: false, failure: editFailure("unavailable") };
  }
  if (!row) return { ok: false, failure: editFailure("not_found") };
  if (row.status !== "draft") return { ok: false, failure: editFailure("not_editable") };

  // The saved draft, read through the same validator as everything else.
  const saved = validateInsightContent(row.content);
  if (!saved.ok) return { ok: false, failure: editFailure("unreadable") };
  return { ok: true, row, saved: saved.value };
}

/**
 * The edited content, checked: it passes the shared validator (shape, text rules,
 * counts) and leaves every piece of evidence exactly as saved. Returns the
 * normalized copy, which is what is written.
 */
function checkEdit(
  saved: InsightContent,
  edited: unknown,
): { ok: true; content: InsightContent } | { ok: false; failure: EditInsightFailure } {
  const checked = validateInsightContent(edited);
  if (!checked.ok) return { ok: false, failure: editFailure("invalid_content", describeIssues(checked.error)) };
  if (!evidencePreserved(saved, checked.value)) return { ok: false, failure: editFailure("evidence_changed") };
  return { ok: true, content: checked.value };
}

/** What a database refusal means to the manager. Only the error CODE is read. */
function failureForDatabaseError(code: string): EditInsightFailure {
  switch (code) {
    case "AI006": // the insight is stale
    case "AI002": // the source reviews no longer match its hash
      return editFailure("stale");
    case "AI007": // not a legal status change
    case "AI008": // content of a draft only
      return editFailure("not_editable");
    case "AI009":
      return editFailure("evidence_changed");
    case "23514": // the content check constraint
      return editFailure("invalid_content");
    case "42501": // not a manager, or a privilege or policy refusal
      return editFailure("forbidden");
    default:
      return editFailure("unavailable");
  }
}

/**
 * One guarded UPDATE of a draft, as the signed-in user. `status = 'draft'` is part
 * of the statement, so it changes nothing if the insight has already moved on.
 * The patch carries only content and/or the new status: never an approver or a time.
 */
async function updateDraft(
  insightId: string,
  patch: { content?: InsightContent; status?: "approved" | "rejected" },
): Promise<{ ok: true } | { ok: false; failure: EditInsightFailure }> {
  try {
    const supabase = await createClient();
    const { content, status } = patch;
    // Only the two columns a manager may write, and only the ones this call is about.
    const columns: { content?: NonNullable<Json>; status?: "approved" | "rejected" } = {};
    if (content) columns.content = content as unknown as NonNullable<Json>;
    if (status) columns.status = status;
    const { data, error } = await supabase
      .from("ai_insights")
      .update(columns)
      .eq("id", insightId)
      .eq("status", "draft")
      .select("id");
    if (error) {
      const code = safeCode(error.code);
      console.error(`Insight not updated (database error ${code}).`);
      return { ok: false, failure: failureForDatabaseError(code) };
    }
    // Nothing matched: it is not a draft any more, or it can not be seen.
    if (data.length === 0) return { ok: false, failure: editFailure("not_editable") };
    return { ok: true };
  } catch (error) {
    unstable_rethrow(error);
    console.error("Insight not updated (the database could not be reached).");
    return { ok: false, failure: editFailure("unavailable") };
  }
}

function refresh(row: InsightRow, alsoEmployee: boolean) {
  revalidatePath(employeeHref(row.employeeId));
  revalidatePath("/manager/employees/[employeeId]", "page");
  // An approval changes what the employee's own dashboard may show; so does a rejection of an earlier one.
  if (alsoEmployee) revalidatePath("/employee");
}

/** Checks `{ insightId, ... }`. Everything else in the input is ignored, never forwarded. */
function parseInsightId(input: unknown): { insightId: string; record: Record<string, unknown> } | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  return isUuid(record.insightId) ? { insightId: record.insightId.toLowerCase(), record } : null;
}

/** Saves the manager's edits to a draft. The evidence behind each claim must be unchanged. */
export async function saveInsightDraft(input: SaveInsightInput): Promise<EditInsightResult> {
  const who = await managerOnly();
  if (!who.ok) return who.failure;

  const parsed = parseInsightId(input);
  if (!parsed || !("content" in parsed.record)) return editFailure("invalid_request");

  const draft = await loadDraft(parsed.insightId);
  if (!draft.ok) return draft.failure;

  const edit = checkEdit(draft.saved, parsed.record.content);
  if (!edit.ok) return edit.failure;

  const saved = await updateDraft(parsed.insightId, { content: edit.content });
  if (!saved.ok) return saved.failure;

  refresh(draft.row, false);
  return { ok: true, message: EDIT_SUCCESS.saved };
}

/**
 * Approves a draft, optionally saving the manager's last edits in the same
 * statement. Approval is refused for a stale draft here, and again by the
 * database, which re-checks the source reviews in its own transaction, stamps the
 * approver and the time, and supersedes the previously approved insight.
 */
export async function approveInsight(input: ApproveInsightInput): Promise<EditInsightResult> {
  const who = await managerOnly();
  if (!who.ok) return who.failure;

  const parsed = parseInsightId(input);
  if (!parsed) return editFailure("invalid_request");
  if (parsed.record.confirm !== true) return editFailure("not_confirmed");

  const draft = await loadDraft(parsed.insightId);
  if (!draft.ok) return draft.failure;
  if (draft.row.staleAt !== null) return editFailure("stale");

  let content: InsightContent | undefined;
  if (parsed.record.content !== undefined) {
    const edit = checkEdit(draft.saved, parsed.record.content);
    if (!edit.ok) return edit.failure;
    content = edit.content;
  }

  const approved = await updateDraft(parsed.insightId, { ...(content ? { content } : {}), status: "approved" });
  if (!approved.ok) return approved.failure;

  refresh(draft.row, true);
  return { ok: true, message: EDIT_SUCCESS.approved };
}

/** Rejects a draft. It is never shown to the employee. Unsaved edits are not kept. */
export async function rejectInsight(input: RejectInsightInput): Promise<EditInsightResult> {
  const who = await managerOnly();
  if (!who.ok) return who.failure;

  const parsed = parseInsightId(input);
  if (!parsed) return editFailure("invalid_request");
  if (parsed.record.confirm !== true) return editFailure("not_confirmed");

  const draft = await loadDraft(parsed.insightId);
  if (!draft.ok) return draft.failure;

  const rejected = await updateDraft(parsed.insightId, { status: "rejected" });
  if (!rejected.ok) return rejected.failure;

  refresh(draft.row, true);
  return { ok: true, message: EDIT_SUCCESS.rejected };
}

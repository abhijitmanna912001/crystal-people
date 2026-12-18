import "server-only";

import { cache } from "react";

import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { queryError } from "@/lib/supabase/query-error";
import { isUuid } from "@/lib/uuid";
import type { Enums, Json } from "@/types/database";

// Reads AI insights as the signed-in user, so Postgres RLS decides what comes
// back. See features/employees/queries.ts for the rules these share (role check
// on top of RLS, no service key, no `use cache`).
//
// In this task only a MANAGER ever reads an insight, and the row may be an
// unapproved draft. RLS already hides drafts, rejected, superseded and stale
// insights from employees, and this module also refuses any caller who is not a
// manager, so a draft can not reach an employee through here even if a page were
// wired up wrongly. The employee's own view of an approved insight is Task 7.

/** What the database holds for one insight, before the content is validated. */
export type InsightRow = {
  id: string;
  employeeId: string;
  status: Enums<"insight_status">;
  /** Untrusted until the shared validator has read it. */
  content: Json;
  sourceReviewCount: number;
  sourceFirstMonth: string;
  sourceLastMonth: string;
  /** Set when a review this insight was built from changed afterwards. */
  staleAt: string | null;
  /** When it was approved, or `null`. Who approved it is NOT readable here (see getInsightProvenance). */
  approvedAt: string | null;
  createdAt: string;
};

// Never created_by or approved_by: the database does not let anyone read them
// through the table (see the hide_actors migration).
const INSIGHT_COLUMNS =
  "id, employee_id, status, content, source_review_count, source_first_month, source_last_month, stale_at, approved_at, created_at";

type InsightColumns = {
  id: string;
  employee_id: string;
  status: Enums<"insight_status">;
  content: Json;
  source_review_count: number;
  source_first_month: string;
  source_last_month: string;
  stale_at: string | null;
  approved_at: string | null;
  created_at: string;
};

function toRow(data: InsightColumns): InsightRow {
  return {
    id: data.id,
    employeeId: data.employee_id,
    status: data.status,
    content: data.content,
    sourceReviewCount: data.source_review_count,
    sourceFirstMonth: data.source_first_month,
    sourceLastMonth: data.source_last_month,
    staleAt: data.stale_at,
    approvedAt: data.approved_at,
    createdAt: data.created_at,
  };
}

/**
 * The newest insight for one employee that is not superseded: a draft, an
 * approved insight or a rejected draft. Managers only. `null` when there is
 * none, or when the id is not a UUID (checked first, because Postgres answers a
 * malformed uuid with an error instead of "no rows").
 */
export const getLatestInsight = cache(async (employeeId: string): Promise<InsightRow | null> => {
  await requireRole("manager");
  if (!isUuid(employeeId)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ai_insights")
    .select(INSIGHT_COLUMNS)
    .eq("employee_id", employeeId)
    .neq("status", "superseded")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw queryError("load the AI insight", error);
  if (!data) return null;
  return toRow(data);
});

/**
 * One insight by id, for a manager who is about to edit, approve or reject it.
 * NOT cached on purpose: a Server Action calls it, changes the row, and the page
 * is then re-rendered in the same request, so a remembered answer would be stale
 * (the same rule as resolveCurrentEmployee in lib/auth/session.ts).
 */
export async function getInsightById(insightId: string): Promise<InsightRow | null> {
  await requireRole("manager");
  if (!isUuid(insightId)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase.from("ai_insights").select(INSIGHT_COLUMNS).eq("id", insightId).maybeSingle();
  if (error) throw queryError("load the AI insight", error);
  return data ? toRow(data) : null;
}

/** The insight an employee can currently see (approved), if there is one: just when, and whether it has gone stale. */
export type ApprovedInsightMeta = { id: string; approvedAt: string | null; stale: boolean };

export const getApprovedInsightMeta = cache(async (employeeId: string): Promise<ApprovedInsightMeta | null> => {
  await requireRole("manager");
  if (!isUuid(employeeId)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("ai_insights")
    .select("id, approved_at, stale_at")
    .eq("employee_id", employeeId)
    .eq("status", "approved")
    .limit(1)
    .maybeSingle();
  if (error) throw queryError("load the approved AI insight", error);
  return data ? { id: data.id, approvedAt: data.approved_at, stale: data.stale_at !== null } : null;
});

/** The NAMES of who requested and who approved an insight. Managers only (the database enforces it too). */
export type InsightProvenance = { createdByName: string; approvedByName: string | null };

export const getInsightProvenance = cache(async (insightId: string): Promise<InsightProvenance | null> => {
  await requireRole("manager");
  if (!isUuid(insightId)) return null;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("get_ai_insight_provenance", { p_insight_id: insightId });
  if (error) throw queryError("load who approved the AI insight", error);
  const row = data[0];
  return row ? { createdByName: row.created_by_name, approvedByName: row.approved_by_name } : null;
});
/**
 * What the database says about generation for one employee, as one row, read
 * with the database clock. Managers only (the database enforces it too). Counts,
 * tokens, timings and codes: never generated content, review text or a prompt.
 */
export type GenerationStatusRow = {
  serverNow: string;
  lastStartedAt: string | null;
  lastStatus: Enums<"insight_generation_status"> | null;
  lastErrorCode: string | null;
  lastInputTokens: number | null;
  lastOutputTokens: number | null;
  lastLatencyMs: number | null;
  lastProviderRequests: number | null;
  runningSince: string | null;
  attempts24h: number;
  inputTokens24h: number;
  outputTokens24h: number;
  providerRequests24h: number;
  failed24h: number;
};
export const getGenerationStatus = cache(async (employeeId: string): Promise<GenerationStatusRow | null> => {
  await requireRole("manager");
  if (!isUuid(employeeId)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_ai_generation_status", { p_employee_id: employeeId });
  if (error) throw queryError("load the generation status", error);
  const row = data[0];
  if (!row) return null;
  return {
    serverNow: row.server_now,
    lastStartedAt: row.last_started_at,
    lastStatus: row.last_status,
    lastErrorCode: row.last_error_code,
    lastInputTokens: row.last_input_tokens,
    lastOutputTokens: row.last_output_tokens,
    lastLatencyMs: row.last_latency_ms,
    lastProviderRequests: row.last_provider_requests,
    runningSince: row.running_since,
    attempts24h: row.attempts_24h,
    inputTokens24h: Number(row.input_tokens_24h),
    outputTokens24h: Number(row.output_tokens_24h),
    providerRequests24h: Number(row.provider_requests_24h),
    failed24h: row.failed_24h,
  };
});
/**
 * Does this insight still match the employee's current reviews? The same
 * comparison the approval guard and the employee's row policy make, asked of the
 * database. `null` when it can not be answered (not a manager, unknown insight).
 */
export const getInsightCurrency = cache(async (insightId: string): Promise<boolean | null> => {
  await requireRole("manager");
  if (!isUuid(insightId)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_ai_insight_currency", { p_insight_id: insightId });
  if (error) throw queryError("check whether the AI insight is current", error);
  return data;
});

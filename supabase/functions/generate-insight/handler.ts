// The generate-insight request handler: authorization, the generation rules, and
// the mapping of every outcome to a safe public response.
//
// PURE. It touches no global and no secret. Everything outside it (the JWT check,
// the database, OpenAI's HTTP endpoint, the clock, logging) is passed in as a
// port, so it runs unchanged in Deno (index.ts) and in Vitest with fakes.
//
// Order of work, and why:
//   1  method                       cheap, reveals nothing
//   2  bearer token present, valid  401 before anything else is learned
//   3  body is exactly {employeeId}              400
//   4  caller is a MANAGER, read from employees, under the caller's own JWT  403
//   5  target is an EMPLOYEE the caller can see                              404
//   6  provider configured                       500 (only after the caller is authorized)
//   7  review snapshot: at least two saved reviews                           422
//   8  same-hash draft or approved insight exists -> return it, no model call (cache)
//   9  start the run: ONE database call that, in one transaction, recovers a dead
//      run, refuses if one is in flight (409), applies the per-employee cooldown
//      and the per-manager daily cap (429), and records the run
//  10  call the model, with the shared validation and one repair attempt, all
//      inside ONE deadline that started when the request arrived (see below)
//  11  record how many provider requests were made (operational data)
//  12  save through the service-role-only SQL function, which re-checks the
//      employee, the review count and the source hash itself
// The time budget: the deadline is fixed once, as `started + GENERATION_DEADLINE_MS`,
// before anything else happens. Every provider attempt, retry wait and the repair
// request share it, so the work before the model (reads, the run start) is counted
// too. If it runs out, the run is marked failed (`deadline_exceeded`, 503) and the
// answer is sent well before the Server Action stops waiting (generation-limits.ts).
// After the deadline only database calls remain, each capped at
// REST_REQUEST_TIMEOUT_MS. The reply is due by `respondBy` = deadline + two such calls
// (CLEANUP_RESERVE_MS): saving the draft and, if that fails, marking the run failed.
// Two things keep that true when the database is slow:
//   * the diagnostic request count is only recorded if recording, saving and, if the
//     save fails, marking the run failed would all still fit before `respondBy`;
//   * marking a run failed a second time (after the first attempt itself failed) is
//     only tried if it fits before `respondBy`.
// And no run is created that has too little time left to reach the model.
// The caller's identity comes from the verified JWT, the role from the database.
// Nothing the request body says about who is asking is used.
//
// Responses carry only {error, requestId, ...small safe fields} or
// {insightId, cached}. Never review text, generated content, a provider message,
// a stack trace or a secret. Logs carry only the fields of LogEvent.

import { PUBLIC_ERROR_STATUS } from "../_shared/errors.ts";
import {
  CLEANUP_RESERVE_MS,
  COOLDOWN_SECONDS,
  DAILY_CAP,
  GENERATION_DEADLINE_MS,
  REST_REQUEST_TIMEOUT_MS,
  STALE_RUN_SECONDS,
} from "../_shared/generation-limits.ts";
import type { ApiErrorCode } from "../_shared/generate-contract.ts";
import { generateInsight } from "../_shared/generate.ts";
import { INSIGHT_SCHEMA_VERSION, type InsightContent } from "../_shared/insight-schema.ts";
import { MIN_ATTEMPT_MS, type FetchLike } from "../_shared/openai-client.ts";
import type { Usage } from "../_shared/openai-response.ts";
import { PROMPT_VERSION } from "../_shared/prompt.ts";
import { parseReviewSnapshot } from "../_shared/source-snapshot.ts";
import type { ProviderConfig, ProviderProblem } from "./config.ts";

// ---------------------------------------------------------------------------
// Rules (constants, not configuration: changing them is a code review)
// ---------------------------------------------------------------------------

// The cost-control numbers live in _shared/generation-limits.ts. They are handed
// to the database function that enforces them, so the check and the insert of a
// run are one transaction.
export { COOLDOWN_SECONDS, DAILY_CAP, GENERATION_DEADLINE_MS, STALE_RUN_SECONDS };
export const MAX_BODY_BYTES = 1024;
/** Per OpenAI request. An attempt is also cut short by the shared deadline, whichever comes first. */
export const PROVIDER_TIMEOUT_MS = 45_000;
export const PROVIDER_MAX_RETRIES = 2;

// ---------------------------------------------------------------------------
// Public error codes (the list lives in _shared/generate-contract.ts, which the
// Next.js caller reads too; this table must name every one of them)
// ---------------------------------------------------------------------------

const STATUS: Record<ApiErrorCode, number> = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  generation_in_progress: 409,
  source_changed: 409,
  insufficient_history: 422,
  rate_limited: 429,
  internal_error: 500,
  ...PUBLIC_ERROR_STATUS,
};

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export type EmployeeRow = { id: string; role: string };

/** Reads made with the CALLER's JWT, so Postgres RLS applies. */
export type UserPort = {
  /** The signed-in user's own employees row, or null. */
  getCaller(userId: string): Promise<EmployeeRow | null>;
  /** An employees row the caller may see, or null. */
  getEmployee(employeeId: string): Promise<EmployeeRow | null>;
  /** The raw result of public.get_review_snapshot. */
  getSnapshot(employeeId: string): Promise<unknown>;
  /** A draft or approved insight with this source hash that is not stale, or null. */
  findReusableInsight(employeeId: string, hash: string): Promise<{ id: string } | null>;
};

export type FailedRun = {
  errorCode: string;
  model?: string | null;
  promptVersion?: string | null;
  schemaVersion?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  providerRequests?: number | null;
};

export type DraftInput = {
  generationId: string;
  content: InsightContent;
  sourceHash: string;
  model: string;
  promptVersion: string;
  schemaVersion: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

/** The service role. Only the narrow operations the generation log and draft creation need. */
export type StartRunLimits = { cooldownSeconds: number; dailyCap: number; staleSeconds: number };
export type StartRunResult =
  /** `recovered` is true when this call also marked a dead run as failed. */
  | { ok: true; id: string; recovered: boolean }
  | { ok: false; reason: "in_progress" | "invalid_target" | "daily_cap"; recovered: boolean }
  | { ok: false; reason: "cooldown"; retryAfterSeconds: number; recovered: boolean };
export type AdminPort = {
  /**
   * Starts a run if the rules allow it, atomically (see start_ai_generation):
   * recovers a dead run, refuses while one is in flight, applies the cooldown
   * and the daily cap, and records the new run.
   */
  startRun(employeeId: string, requestedBy: string, limits: StartRunLimits): Promise<StartRunResult>;
  /** Records the number of provider requests while the run is still running. */
  recordProviderRequests(runId: string, count: number): Promise<void>;
  failRun(runId: string, details: FailedRun): Promise<void>;
  /** Calls create_ai_insight_draft. `sqlState` is the database error code, or null if unknown. */
  createDraft(input: DraftInput): Promise<{ ok: true; insightId: string } | { ok: false; sqlState: string | null }>;
};

/** The only things that may be logged. Adding a field here is a deliberate, reviewed change. */
export type LogEvent = {
  event: "generate_insight";
  requestId: string;
  outcome: string;
  httpStatus: number;
  latencyMs: number;
  errorCode?: string;
  cached?: boolean;
  generationId?: string;
  providerRequests?: number;
  repaired?: boolean;
  /** A dead run was found and marked failed by this request. */
  recoveredRun?: boolean;
  inputTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
};

export type Deps = {
  /** Null when the secrets are missing or invalid; `problem` names the setting, never its value. */
  provider: { ok: true; value: ProviderConfig } | { ok: false; problem: ProviderProblem | "supabase_config" };
  /** Verifies the JWT with the auth server. Returns the user id, or null for an invalid, expired or anonymous token. */
  authenticate(token: string): Promise<{ userId: string } | null>;
  forUser(token: string): UserPort;
  admin: AdminPort;
  fetchFn: FetchLike;
  sleep(ms: number): Promise<void>;
  random(): number;
  now(): number;
  newRequestId(): string;
  /** A stable hash of the manager's employee id, sent to OpenAI as safety_identifier. */
  safetyId(managerId: string): Promise<string>;
  log(event: LogEvent): void;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = { employeeId: string };

function parseBody(text: string): Body | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) if (key !== "employeeId") return null;
  if (typeof record.employeeId !== "string" || !UUID.test(record.employeeId)) return null;
  return { employeeId: record.employeeId.toLowerCase() };
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header);
  return match && match[1].length <= 4096 ? match[1] : null;
}

/** What each database error from create_ai_insight_draft means to the caller, and what to record on the run. */
const DRAFT_ERRORS: Record<string, { api: ApiErrorCode; runCode: string; markRunFailed: boolean }> = {
  AI001: { api: "insufficient_history", runCode: "insufficient_history", markRunFailed: true },
  AI002: { api: "source_changed", runCode: "source_changed", markRunFailed: true },
  // The run is no longer running (someone else finished or abandoned it): nothing to mark.
  AI003: { api: "generation_in_progress", runCode: "run_not_running", markRunFailed: false },
  AI004: { api: "not_found", runCode: "invalid_target", markRunFailed: true },
  AI005: { api: "internal_error", runCode: "forbidden_context", markRunFailed: true },
  "23514": { api: "invalid_model_output", runCode: "invalid_content", markRunFailed: true },
  "23505": { api: "generation_in_progress", runCode: "draft_conflict", markRunFailed: true },
};

// ---------------------------------------------------------------------------
// The handler
// ---------------------------------------------------------------------------

export async function handleRequest(request: Request, deps: Deps): Promise<Response> {
  const requestId = deps.newRequestId();
  const started = deps.now();
  const deadlineAt = started + GENERATION_DEADLINE_MS;
  /** The latest moment the reply should be sent: the deadline, then the database cleanup. */
  const respondBy = deadlineAt + CLEANUP_RESERVE_MS;
  /** True if `calls` sequential database calls, each taking its full timeout, would still end by `respondBy`. */
  const cleanupFits = (calls: number): boolean => deps.now() + calls * REST_REQUEST_TIMEOUT_MS <= respondBy;
  let failAttempts = 0;
  let runId: string | null = null;

  const respond = (
    status: number,
    body: Record<string, unknown>,
    outcome: string,
    extra: Partial<LogEvent> = {},
    headers: Record<string, string> = {},
  ): Response => {
    deps.log({
      event: "generate_insight",
      requestId,
      outcome,
      httpStatus: status,
      latencyMs: Math.max(0, deps.now() - started),
      ...(runId !== null ? { generationId: runId } : {}),
      ...extra,
    });
    return new Response(JSON.stringify({ ...body, requestId }), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
        ...headers,
      },
    });
  };

  const fail = (code: ApiErrorCode, extra: Partial<LogEvent> = {}, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    respond(STATUS[code], { error: code, ...body }, code, { errorCode: code, ...extra }, headers);

  /** Marks the run failed. Counted, so a repeat attempt can be held back when time is short. */
  const markFailed = async (id: string, details: FailedRun): Promise<void> => {
    failAttempts += 1;
    await deps.admin.failRun(id, details);
  };

  try {
    // 1. Method.
    if (request.method !== "POST") return fail("invalid_request", {}, {}, { Allow: "POST" });

    // 2. Who is calling? The platform already checked the JWT (verify_jwt); this
    //    asks the auth server again, so the check does not depend on that setting.
    const token = bearerToken(request);
    if (token === null) return fail("unauthenticated");
    const identity = await deps.authenticate(token);
    if (identity === null) return fail("unauthenticated");

    // 3. The request.
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "") || declared > MAX_BODY_BYTES) {
      return fail("invalid_request");
    }
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return fail("invalid_request");
    const body = parseBody(text);
    if (body === null) return fail("invalid_request");

    // 4. The caller must be a manager, according to the database, as themselves.
    const user = deps.forUser(token);
    const caller = await user.getCaller(identity.userId);
    if (caller === null || caller.role !== "manager") return fail("forbidden");

    // 5. The target must be an employee the caller can see. Unknown, hidden and
    //    "not an employee" (for example a manager) are the same answer.
    const target = await user.getEmployee(body.employeeId);
    if (target === null || target.role !== "employee") return fail("not_found");

    // 6. Provider secrets.
    if (!deps.provider.ok) return fail("not_configured", { errorCode: deps.provider.problem });
    const provider = deps.provider.value;

    // 7. At least two saved reviews (the latest 12 are what the snapshot holds).
    const snapshot = parseReviewSnapshot(await user.getSnapshot(target.id));
    if (!snapshot.ok) {
      return snapshot.error === "insufficient_history" ? fail("insufficient_history") : fail("internal_error");
    }

    // 8. Same reviews, same insight: no model call. There is no way to skip this:
    //    it is the first cost control, and the others below only apply when the
    //    reviews really have changed.
    const reusable = await user.findReusableInsight(target.id, snapshot.value.hash);
    if (reusable !== null) return respond(200, { insightId: reusable.id, cached: true }, "cached", { cached: true });
    // 9. Start the run, atomically: dead-run recovery, "already running", the
    //    cooldown and the daily cap are decided in the same transaction that
    //    records the run, so two requests can not both slip through. Cooldown and
    //    cap count every run, failed ones included, because a failed run may
    //    already have been billed.
    //    Not if the time is already so short that the model could not be called
    //    afterwards (this call may itself take up to REST_REQUEST_TIMEOUT_MS): a run
    //    created then could only fail at once, and would still use up the cooldown.
    if (deadlineAt - deps.now() < REST_REQUEST_TIMEOUT_MS + Math.min(PROVIDER_TIMEOUT_MS, MIN_ATTEMPT_MS)) {
      return fail("upstream_unavailable", { errorCode: "deadline_exceeded" });
    }
    const run = await deps.admin.startRun(target.id, caller.id, {
      cooldownSeconds: COOLDOWN_SECONDS,
      dailyCap: DAILY_CAP,
      staleSeconds: STALE_RUN_SECONDS,
    });
    if (!run.ok) {
      const extra: Partial<LogEvent> = run.recovered ? { recoveredRun: true } : {};
      if (run.reason === "cooldown") {
        return fail("rate_limited", extra, { reason: "cooldown", retryAfterSeconds: run.retryAfterSeconds }, { "Retry-After": String(run.retryAfterSeconds) });
      }
      if (run.reason === "daily_cap") return fail("rate_limited", extra, { reason: "daily_cap" });
      return fail(run.reason === "in_progress" ? "generation_in_progress" : "not_found", extra);
    }
    runId = run.id;
    // 10. The model.
    const outcome = await generateInsight({
      snapshot: snapshot.value,
      model: provider.model,
      safetyIdentifier: await deps.safetyId(caller.id),
      client: {
        apiKey: provider.apiKey,
        baseUrl: provider.baseUrl,
        fetchFn: deps.fetchFn,
        timeoutMs: PROVIDER_TIMEOUT_MS,
        maxRetries: PROVIDER_MAX_RETRIES,
        // Absolute, from the start of the request. Not recomputed for a retry or the repair.
        deadlineAt,
        sleep: deps.sleep,
        random: deps.random,
        now: deps.now,
      },
    });
    const usageLog = (usage: Usage | null): Partial<LogEvent> => ({
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      reasoningTokens: usage?.reasoningTokens ?? null,
      providerRequests: outcome.requests,
      repaired: outcome.repaired,
    });

    if (!outcome.ok) {
      await markFailed(runId, {
        errorCode: outcome.failure.errorCode,
        model: provider.model,
        promptVersion: PROMPT_VERSION,
        schemaVersion: INSIGHT_SCHEMA_VERSION,
        inputTokens: outcome.usage?.inputTokens ?? null,
        outputTokens: outcome.usage?.outputTokens ?? null,
        latencyMs: outcome.latencyMs,
        providerRequests: outcome.requests,
      });
      const code = outcome.failure.publicCode;
      return respond(STATUS[code], { error: code }, code, { errorCode: outcome.failure.errorCode, ...usageLog(outcome.usage) });
    }

    // 11. Operational data, while the run is still open (a finished run is frozen).
    //     Best effort: failing to record a count must not lose a good insight. It is
    //     skipped when the database is slow AND the time is nearly up, so that
    //     recording, saving and (if saving fails) failing the run still end by `respondBy`.
    if (cleanupFits(3)) {
      try {
        await deps.admin.recordProviderRequests(runId, outcome.requests);
      } catch {
        // Nothing to do. The count is diagnostic only.
      }
    }
    // 12. Save. create_ai_insight_draft re-checks everything against the database.
    const saved = await deps.admin.createDraft({
      generationId: runId,
      content: outcome.content,
      sourceHash: snapshot.value.hash,
      model: outcome.model ?? provider.model,
      promptVersion: outcome.promptVersion,
      schemaVersion: outcome.schemaVersion,
      inputTokens: outcome.usage?.inputTokens ?? null,
      outputTokens: outcome.usage?.outputTokens ?? null,
      latencyMs: outcome.latencyMs,
    });

    if (!saved.ok) {
      const known = saved.sqlState === null ? undefined : DRAFT_ERRORS[saved.sqlState];
      const mapped = known ?? { api: "internal_error" as const, runCode: "save_failed", markRunFailed: true };
      if (mapped.markRunFailed) {
        await markFailed(runId, { errorCode: mapped.runCode, model: provider.model, latencyMs: outcome.latencyMs });
      }
      return respond(STATUS[mapped.api], { error: mapped.api }, mapped.api, { errorCode: mapped.runCode, ...usageLog(outcome.usage) });
    }

    return respond(201, { insightId: saved.insightId, cached: false }, "created", { cached: false, ...(run.recovered ? { recoveredRun: true } : {}), ...usageLog(outcome.usage) });
  } catch (error) {
    // Anything unexpected. Only the error's class name is kept: a message can
    // contain a query, a URL or data.
    const name = error instanceof Error ? error.name.slice(0, 40) : "unknown";
    // The first attempt is always made. A second one, after an earlier attempt
    // failed, only if it can still end by `respondBy`.
    if (runId !== null && (failAttempts === 0 || cleanupFits(1))) {
      try {
        await markFailed(runId, { errorCode: "internal_error" });
      } catch {
        // The stale-run recovery will clear it.
      }
    }
    return respond(500, { error: "internal_error" }, "internal_error", { errorCode: name.replace(/[^a-zA-Z0-9_]/g, "_") });
  }
}

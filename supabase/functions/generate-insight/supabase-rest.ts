// The database and auth ports, over plain HTTP (PostgREST and GoTrue).
//
// Why not supabase-js: a function that imports `npm:@supabase/supabase-js` makes
// the runtime download it on first load, which needs the network and a registry.
// The few calls made here are small and fixed, a fake `fetch` can test them in
// Node, and there is nothing to keep in step. If this grows, switch to the
// client library; the Ports in handler.ts do not change.
//
// Two kinds of request:
//   * AS THE CALLER:  apikey = publishable key, Authorization = the caller's JWT.
//     Postgres RLS applies. Used to read the caller's role, the target, the review
//     snapshot and existing insights.
//   * AS THE SERVICE ROLE: apikey = secret key. Used only for start_ai_generation,
//     the generation log updates and create_ai_insight_draft. A new-style secret key (`sb_secret_...`) is
//     sent ONLY in the `apikey` header, never as a bearer token; a legacy
//     service_role JWT is sent as both, which is how PostgREST reads it.
//
// Safety:
//   * Every id placed in a URL is checked to be a UUID first, and values are
//     URL-encoded, so a request can not alter the query.
//   * A failed request becomes a RestError holding only the HTTP status and the
//     database error CODE. The response body (which can echo data) is dropped.
//   * The service key is held in this closure. It is never returned or logged.

import { REST_REQUEST_TIMEOUT_MS } from "../_shared/generation-limits.ts";
import type { Result } from "../_shared/result.ts";
import type { AdminPort, DraftInput, EmployeeRow, FailedRun, UserPort } from "./handler.ts";
import type { SupabaseConfig } from "./config.ts";

export type RestFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** A failed database or auth request. Carries no body and no message from the server. */
export class RestError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super("rest request failed");
    this.name = "RestError";
    this.status = status;
    this.code = code;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^v1:[0-9a-f]{64}$/;

function uuid(value: string): string {
  if (!UUID.test(value)) throw new RestError(0, "invalid_identifier");
  return value.toLowerCase();
}

function hash(value: string): string {
  if (!HASH.test(value)) throw new RestError(0, "invalid_identifier");
  return value;
}

/** The short database error code (a SQLSTATE such as "23505"), if the body carries one. */
function errorCodeOf(text: string): string | null {
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "object" && body !== null && "code" in body) {
      const code = (body as { code: unknown }).code;
      if (typeof code === "string" && /^[A-Za-z0-9_]{1,16}$/.test(code)) return code;
    }
  } catch {
    // Not JSON.
  }
  return null;
}

type Call = { status: number; json: unknown; headers: { get(name: string): string | null } };

export function createRestClient(config: SupabaseConfig, fetchFn: RestFetch) {
  async function call(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<Call> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REST_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${config.url}${path}`, {
        method,
        headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const text = await response.text();
      if (response.status < 200 || response.status > 299) throw new RestError(response.status, errorCodeOf(text));
      let json: unknown = null;
      if (text.length > 0) {
        try {
          json = JSON.parse(text);
        } catch {
          throw new RestError(response.status, "invalid_response");
        }
      }
      return { status: response.status, json, headers: response.headers };
    } catch (error) {
      if (error instanceof RestError) throw error;
      // Timeout or network failure. The original error is dropped on purpose.
      throw new RestError(0, controller.signal.aborted ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
    }
  }

  const asUser = (token: string): Record<string, string> => ({
    apikey: config.publishableKey,
    Authorization: `Bearer ${token}`,
  });

  // A legacy service_role key is a JWT and must be sent as the bearer token too.
  // A new-style `sb_secret_...` key is not a JWT and goes in `apikey` only.
  const asService: Record<string, string> = config.secretKey.startsWith("eyJ")
    ? { apikey: config.secretKey, Authorization: `Bearer ${config.secretKey}` }
    : { apikey: config.secretKey };

  const rows = (json: unknown): Array<Record<string, unknown>> =>
    Array.isArray(json) ? json.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null) : [];

  const employeeRow = (row: Record<string, unknown> | undefined): EmployeeRow | null =>
    row && typeof row.id === "string" && typeof row.role === "string" ? { id: row.id, role: row.role } : null;

  return {
    /** Asks the auth server who the token belongs to. Null for an invalid, expired or anonymous token. */
    async authenticate(token: string): Promise<{ userId: string } | null> {
      try {
        const { json } = await call("GET", "/auth/v1/user", asUser(token));
        const user = json as { id?: unknown; is_anonymous?: unknown } | null;
        if (!user || typeof user.id !== "string" || !UUID.test(user.id) || user.is_anonymous === true) return null;
        return { userId: user.id.toLowerCase() };
      } catch (error) {
        // 401 and 403 mean "not a valid session". Anything else is a real failure.
        if (error instanceof RestError && (error.status === 401 || error.status === 403)) return null;
        throw error;
      }
    },

    forUser(token: string): UserPort {
      const headers = asUser(token);
      return {
        async getCaller(userId) {
          const { json } = await call("GET", `/rest/v1/employees?select=id,role&auth_user_id=eq.${uuid(userId)}&limit=1`, headers);
          return employeeRow(rows(json)[0]);
        },
        async getEmployee(employeeId) {
          const { json } = await call("GET", `/rest/v1/employees?select=id,role&id=eq.${uuid(employeeId)}&limit=1`, headers);
          return employeeRow(rows(json)[0]);
        },
        async getSnapshot(employeeId) {
          const { json } = await call("POST", "/rest/v1/rpc/get_review_snapshot", headers, { p_employee_id: uuid(employeeId) });
          return json;
        },
        async findReusableInsight(employeeId, sourceHash) {
          // Compared inside the database: the hash column can not be read through the API.
          const { json } = await call(
            "POST",
            "/rest/v1/rpc/find_reusable_ai_insight",
            headers,
            { p_employee_id: uuid(employeeId), p_source_hash: hash(sourceHash) },
          );
          return typeof json === "string" && UUID.test(json) ? { id: json } : null;
        },
      };
    },
    admin: {
      async startRun(employeeId, requestedBy, limits) {
        // The numbers are validated by the database function as well; they are
        // integers here so nothing odd is ever sent.
        for (const value of [limits.cooldownSeconds, limits.dailyCap, limits.staleSeconds]) {
          if (!Number.isInteger(value)) throw new RestError(0, "invalid_identifier");
        }
        const body = {
          p_employee_id: uuid(employeeId),
          p_requested_by: uuid(requestedBy),
          p_cooldown_seconds: limits.cooldownSeconds,
          p_daily_cap: limits.dailyCap,
          p_stale_seconds: limits.staleSeconds,
        };
        try {
          const { json } = await call("POST", "/rest/v1/rpc/start_ai_generation", asService, body);
          const row = rows(json)[0];
          if (!row || typeof row.outcome !== "string") throw new RestError(0, "invalid_response");
          const recovered = typeof row.recovered_run_id === "string";
          switch (row.outcome) {
            case "started":
              if (typeof row.run_id !== "string" || !UUID.test(row.run_id)) throw new RestError(0, "invalid_response");
              return { ok: true as const, id: row.run_id, recovered };
            case "in_progress":
            case "daily_cap":
              return { ok: false as const, reason: row.outcome, recovered };
            case "cooldown": {
              const wait = row.retry_after_seconds;
              if (typeof wait !== "number" || !Number.isInteger(wait) || wait < 1) throw new RestError(0, "invalid_response");
              return { ok: false as const, reason: "cooldown" as const, retryAfterSeconds: wait, recovered };
            }
            default:
              throw new RestError(0, "invalid_response");
          }
        } catch (error) {
          if (error instanceof RestError && error.code === "AI004") return { ok: false as const, reason: "invalid_target" as const, recovered: false };
          throw error;
        }
      },
      async recordProviderRequests(runId, count) {
        if (!Number.isInteger(count) || count < 0 || count > 20) throw new RestError(0, "invalid_identifier");
        // Only a run that is still running can be updated.
        await call(
          "PATCH",
          `/rest/v1/ai_insight_generations?id=eq.${uuid(runId)}&status=eq.running`,
          { ...asService, Prefer: "return=minimal" },
          { provider_requests: count },
        );
      },
      async failRun(runId: string, details: FailedRun) {
        const patch: Record<string, unknown> = { status: "failed", error_code: details.errorCode };
        if (details.model != null) patch.model = details.model.slice(0, 100);
        if (details.promptVersion != null) patch.prompt_version = details.promptVersion;
        if (details.schemaVersion != null) patch.schema_version = details.schemaVersion;
        if (details.inputTokens != null) patch.input_tokens = details.inputTokens;
        if (details.outputTokens != null) patch.output_tokens = details.outputTokens;
        if (details.latencyMs != null) patch.latency_ms = Math.round(details.latencyMs);
        if (details.providerRequests != null) patch.provider_requests = Math.max(0, Math.min(20, Math.round(details.providerRequests)));
        // Only a run that is still running can be failed.
        await call("PATCH", `/rest/v1/ai_insight_generations?id=eq.${uuid(runId)}&status=eq.running`, { ...asService, Prefer: "return=minimal" }, patch);
      },

      async createDraft(input: DraftInput) {
        // Validated BEFORE the try, so a bad identifier is a thrown error and is
        // never mistaken for a database error code.
        const body = {
          p_generation_id: uuid(input.generationId),
          p_content: input.content,
          p_source_hash: hash(input.sourceHash),
          p_model: input.model,
          p_prompt_version: input.promptVersion,
          p_schema_version: input.schemaVersion,
          p_input_tokens: input.inputTokens,
          p_output_tokens: input.outputTokens,
          p_latency_ms: Math.round(input.latencyMs),
        };
        try {
          const { json } = await call("POST", "/rest/v1/rpc/create_ai_insight_draft", asService, body);
          if (typeof json !== "string" || !UUID.test(json)) return { ok: false as const, sqlState: null };
          return { ok: true as const, insightId: json };
        } catch (error) {
          if (error instanceof RestError) return { ok: false as const, sqlState: error.code };
          throw error;
        }
      },
    } satisfies AdminPort,
  };
}

export type RestClient = ReturnType<typeof createRestClient>;

/** For the type of a result that may be a problem code. Kept here so tests share it. */
export type { Result };

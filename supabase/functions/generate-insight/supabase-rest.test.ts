// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { REST_REQUEST_TIMEOUT_MS } from "../_shared/generation-limits.ts";
import { validContent } from "../_shared/testing/fixtures.ts";
import type { SupabaseConfig } from "./config.ts";
import { createRestClient, RestError, type RestFetch } from "./supabase-rest.ts";

const EMP = "33333333-3333-4333-8333-333333333333";
const MGR = "22222222-2222-4222-8222-222222222222";
const RUN = "55555555-5555-4555-8555-555555555555";
const HASH = `v1:${"a".repeat(64)}`;
const TOKEN = "user.token.jwt";
const LIMITS = { cooldownSeconds: 60, dailyCap: 30, staleSeconds: 180 };
const STARTED = (extra: Record<string, unknown> = {}) => [{ outcome: "started", run_id: RUN, retry_after_seconds: null, recovered_run_id: null, ...extra }];

const NEW_STYLE: SupabaseConfig = { url: "http://kong:8000", publishableKey: "sb_publishable_test", secretKey: "sb_secret_test_not_real" };
const LEGACY: SupabaseConfig = { url: "http://kong:8000", publishableKey: "eyJanon.not.real", secretKey: "eyJservice.not.real" };

type Recorded = { url: string; method: string; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string>; throws?: Error; hangs?: boolean };

function setup(config: SupabaseConfig, replies: Reply[]) {
  const calls: Recorded[] = [];
  const fetchFn: RestFetch = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply.throws) return Promise.reject(reply.throws);
    if (reply.hangs) return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    const headers = reply.headers ?? {};
    return Promise.resolve({
      status: reply.status ?? 200,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      text: () => Promise.resolve(reply.text ?? (reply.json === undefined ? "" : JSON.stringify(reply.json))),
    });
  };
  return { client: createRestClient(config, fetchFn), calls };
}

describe("authenticate", () => {
  it("asks the auth server about the token, using the publishable key as apikey", async () => {
    const { client, calls } = setup(NEW_STYLE, [{ json: { id: MGR.toUpperCase(), aud: "authenticated" } }]);
    expect(await client.authenticate(TOKEN)).toEqual({ userId: MGR });
    expect(calls[0].url).toBe("http://kong:8000/auth/v1/user");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].headers).toMatchObject({ apikey: "sb_publishable_test", Authorization: `Bearer ${TOKEN}` });
  });

  it("never sends the secret key to the auth server", async () => {
    const { client, calls } = setup(NEW_STYLE, [{ json: { id: MGR } }]);
    await client.authenticate(TOKEN);
    expect(JSON.stringify(calls)).not.toContain("sb_secret_test_not_real");
  });

  it.each([401, 403])("returns null for HTTP %i (an invalid or expired token)", async (status) => {
    const { client } = setup(NEW_STYLE, [{ status, json: { msg: "invalid JWT" } }]);
    expect(await client.authenticate(TOKEN)).toBeNull();
  });

  it("returns null for an anonymous user", async () => {
    const { client } = setup(NEW_STYLE, [{ json: { id: MGR, is_anonymous: true } }]);
    expect(await client.authenticate(TOKEN)).toBeNull();
  });

  it.each([{}, { id: 5 }, { id: "not-a-uuid" }, null, []])("returns null for a body that is not a user: %j", async (json) => {
    const { client } = setup(NEW_STYLE, [{ json }]);
    expect(await client.authenticate(TOKEN)).toBeNull();
  });

  it("throws (a real failure) when the auth server is down or errors", async () => {
    await expect(setup(NEW_STYLE, [{ status: 500, json: {} }]).client.authenticate(TOKEN)).rejects.toBeInstanceOf(RestError);
    await expect(setup(NEW_STYLE, [{ throws: new TypeError("fetch failed") }]).client.authenticate(TOKEN)).rejects.toMatchObject({ code: "network" });
  });
});

describe("requests made as the caller", () => {
  const user = (config = NEW_STYLE, replies: Reply[] = [{ json: [] }]) => {
    const { client, calls } = setup(config, replies);
    return { port: client.forUser(TOKEN), calls };
  };

  it("sends the caller's JWT as the bearer token and the publishable key as apikey, never the secret key", async () => {
    const { port, calls } = user();
    await port.getCaller(MGR);
    await port.getEmployee(EMP);
    await port.getSnapshot(EMP);
    await port.findReusableInsight(EMP, HASH);
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.headers.apikey).toBe("sb_publishable_test");
      expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    }
    expect(JSON.stringify(calls)).not.toContain("sb_secret_test_not_real");
  });

  it("reads the caller's employee row by auth user id", async () => {
    const { port, calls } = user(NEW_STYLE, [{ json: [{ id: MGR, role: "manager" }] }]);
    expect(await port.getCaller(MGR)).toEqual({ id: MGR, role: "manager" });
    expect(calls[0].url).toBe(`http://kong:8000/rest/v1/employees?select=id,role&auth_user_id=eq.${MGR}&limit=1`);
  });

  it("returns null when RLS shows no row", async () => {
    const { port } = user();
    expect(await port.getCaller(MGR)).toBeNull();
    expect(await port.getEmployee(EMP)).toBeNull();
  });

  it("ignores rows that do not have the expected shape", async () => {
    const { port } = user(NEW_STYLE, [{ json: [{ id: 5, role: null }] }]);
    expect(await port.getEmployee(EMP)).toBeNull();
  });

  it("calls the snapshot RPC with the employee id and returns the JSON as it is", async () => {
    const snapshot = { hash: HASH, reviews: [] };
    const { port, calls } = user(NEW_STYLE, [{ json: snapshot }]);
    expect(await port.getSnapshot(EMP)).toEqual(snapshot);
    expect(calls[0]).toMatchObject({ method: "POST", url: "http://kong:8000/rest/v1/rpc/get_review_snapshot", body: { p_employee_id: EMP } });
  });

  it("looks for a reusable insight by hash through the database function, not by filtering the hidden column", async () => {
    const { port, calls } = user(NEW_STYLE, [{ json: RUN }]);
    expect(await port.findReusableInsight(EMP, HASH)).toEqual({ id: RUN });
    expect(calls[0]).toMatchObject({
      method: "POST",
      url: "http://kong:8000/rest/v1/rpc/find_reusable_ai_insight",
      body: { p_employee_id: EMP, p_source_hash: HASH },
    });
    expect(calls[0].url).not.toContain("source_review_hash");
  });
  it("finds nothing when the function answers null", async () => {
    expect(await user(NEW_STYLE, [{ json: null }]).port.findReusableInsight(EMP, HASH)).toBeNull();
    expect(await user(NEW_STYLE, [{ json: "not-a-uuid" }]).port.findReusableInsight(EMP, HASH)).toBeNull();
  });

  it("rejects an id that is not a UUID before any request, so a query can not be altered", async () => {
    const { port, calls } = user();
    for (const bad of [`${EMP}&role=eq.manager`, "1 or 1=1", `${EMP}%26x`, "", "emp-001"]) {
      await expect(port.getEmployee(bad)).rejects.toMatchObject({ code: "invalid_identifier" });
      await expect(port.getSnapshot(bad)).rejects.toMatchObject({ code: "invalid_identifier" });
    }
    await expect(port.findReusableInsight(EMP, "v1:abc&x=y")).rejects.toMatchObject({ code: "invalid_identifier" });
    expect(calls).toHaveLength(0);
  });
});

describe("requests made as the service role", () => {
  it("sends a new-style secret key ONLY in the apikey header", async () => {
    const { client, calls } = setup(NEW_STYLE, [{ json: STARTED() }]);
    await client.admin.startRun(EMP, MGR, LIMITS);
    expect(calls[0].headers.apikey).toBe("sb_secret_test_not_real");
    expect(calls[0].headers.Authorization).toBeUndefined();
  });

  it("sends a legacy service_role JWT as both apikey and bearer token", async () => {
    const { client, calls } = setup(LEGACY, [{ json: STARTED() }]);
    await client.admin.startRun(EMP, MGR, LIMITS);
    expect(calls[0].headers).toMatchObject({ apikey: "eyJservice.not.real", Authorization: "Bearer eyJservice.not.real" });
  });

  it("never sends the caller's token to the service-role calls, nor the publishable key", async () => {
    const { client, calls } = setup(NEW_STYLE, [{ json: STARTED() }]);
    await client.admin.startRun(EMP, MGR, LIMITS);
    expect(JSON.stringify(calls)).not.toContain("sb_publishable_test");
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
  });

  describe("startRun", () => {
    it("calls start_ai_generation with the ids and the three limits, and nothing else", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ json: STARTED() }]);
      expect(await client.admin.startRun(EMP, MGR, LIMITS)).toEqual({ ok: true, id: RUN, recovered: false });
      expect(calls[0]).toMatchObject({
        method: "POST",
        url: "http://kong:8000/rest/v1/rpc/start_ai_generation",
        body: { p_employee_id: EMP, p_requested_by: MGR, p_cooldown_seconds: 60, p_daily_cap: 30, p_stale_seconds: 180 },
      });
      expect(Object.keys(calls[0].body as object).sort()).toEqual(["p_cooldown_seconds", "p_daily_cap", "p_employee_id", "p_requested_by", "p_stale_seconds"]);
    });
    it("reports that a dead run was recovered", async () => {
      const { client } = setup(NEW_STYLE, [{ json: STARTED({ recovered_run_id: EMP }) }]);
      expect(await client.admin.startRun(EMP, MGR, LIMITS)).toEqual({ ok: true, id: RUN, recovered: true });
    });
    it.each(["in_progress", "daily_cap"])("reports %s", async (outcome) => {
      const { client } = setup(NEW_STYLE, [{ json: [{ outcome, run_id: null, retry_after_seconds: null, recovered_run_id: null }] }]);
      expect(await client.admin.startRun(EMP, MGR, LIMITS)).toEqual({ ok: false, reason: outcome, recovered: false });
    });
    it("reports a cooldown with the wait", async () => {
      const { client } = setup(NEW_STYLE, [{ json: [{ outcome: "cooldown", run_id: null, retry_after_seconds: 42, recovered_run_id: null }] }]);
      expect(await client.admin.startRun(EMP, MGR, LIMITS)).toEqual({ ok: false, reason: "cooldown", retryAfterSeconds: 42, recovered: false });
    });
    it.each([
      ["a cooldown with no wait", [{ outcome: "cooldown", run_id: null, retry_after_seconds: null }]],
      ["a cooldown with a zero wait", [{ outcome: "cooldown", run_id: null, retry_after_seconds: 0 }]],
      ["a started run with no id", [{ outcome: "started", run_id: null }]],
      ["a started run with an id that is not a UUID", [{ outcome: "started", run_id: "x" }]],
      ["an outcome it does not know", [{ outcome: "maybe" }]],
      ["no row", []],
      ["a body that is not a list", { outcome: "started" }],
    ])("fails closed on %s", async (_name, json) => {
      const { client } = setup(NEW_STYLE, [{ json }]);
      await expect(client.admin.startRun(EMP, MGR, LIMITS)).rejects.toMatchObject({ code: "invalid_response" });
    });
    it("reports a target the database refuses (AI004)", async () => {
      const { client } = setup(NEW_STYLE, [{ status: 400, json: { code: "AI004", message: "invalid_target" } }]);
      expect(await client.admin.startRun(EMP, MGR, LIMITS)).toEqual({ ok: false, reason: "invalid_target", recovered: false });
    });
    it("throws for any other failure", async () => {
      const { client } = setup(NEW_STYLE, [{ status: 500, json: { code: "XX000" } }]);
      await expect(client.admin.startRun(EMP, MGR, LIMITS)).rejects.toMatchObject({ status: 500, code: "XX000" });
    });
    it("refuses a non-integer limit and an invalid id before any request", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ json: STARTED() }]);
      await expect(client.admin.startRun(EMP, MGR, { ...LIMITS, dailyCap: 30.5 })).rejects.toMatchObject({ code: "invalid_identifier" });
      await expect(client.admin.startRun(EMP, MGR, { ...LIMITS, cooldownSeconds: Number.NaN })).rejects.toMatchObject({ code: "invalid_identifier" });
      await expect(client.admin.startRun("x", MGR, LIMITS)).rejects.toMatchObject({ code: "invalid_identifier" });
      expect(calls).toHaveLength(0);
    });
    it("no longer reads or writes the runs table directly", () => {
      expect(Object.keys(createRestClient(NEW_STYLE, (() => Promise.reject(new Error("no"))) as RestFetch).admin).sort()).toEqual([
        "createDraft",
        "failRun",
        "recordProviderRequests",
        "startRun",
      ]);
    });
  });
  describe("recordProviderRequests", () => {
    it("updates only a run that is still running, with only the count", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ status: 204, text: "" }]);
      await client.admin.recordProviderRequests(RUN, 2);
      expect(calls[0]).toMatchObject({
        method: "PATCH",
        url: `http://kong:8000/rest/v1/ai_insight_generations?id=eq.${RUN}&status=eq.running`,
        body: { provider_requests: 2 },
      });
    });
    it.each([-1, 21, 1.5, Number.NaN])("refuses %s before any request", async (count) => {
      const { client, calls } = setup(NEW_STYLE, [{ status: 204, text: "" }]);
      await expect(client.admin.recordProviderRequests(RUN, count)).rejects.toMatchObject({ code: "invalid_identifier" });
      expect(calls).toHaveLength(0);
    });
  });
  describe("failRun", () => {
    it("marks only a run that is still running, with only the fields it was given", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ status: 204, text: "" }]);
      await client.admin.failRun(RUN, { errorCode: "model_refusal", model: "m", inputTokens: 10, outputTokens: 2, latencyMs: 1234.6, providerRequests: 2 });
      expect(calls[0]).toMatchObject({
        method: "PATCH",
        url: `http://kong:8000/rest/v1/ai_insight_generations?id=eq.${RUN}&status=eq.running`,
        body: { status: "failed", error_code: "model_refusal", model: "m", input_tokens: 10, output_tokens: 2, latency_ms: 1235, provider_requests: 2 },
      });
      expect(calls[0].headers.Prefer).toBe("return=minimal");
    });

    it("sends nothing but the status and code when that is all it has", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ status: 204, text: "" }]);
      await client.admin.failRun(RUN, { errorCode: "run_abandoned" });
      expect(calls[0].body).toEqual({ status: "failed", error_code: "run_abandoned" });
    });

    it("never writes generated_content or any identity column", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ status: 204, text: "" }]);
      await client.admin.failRun(RUN, { errorCode: "x", model: "m", promptVersion: "p", schemaVersion: "s", inputTokens: 1, outputTokens: 1, latencyMs: 1 });
      const keys = Object.keys(calls[0].body as object);
      for (const forbidden of ["generated_content", "employee_id", "requested_by", "id", "created_at"]) expect(keys).not.toContain(forbidden);
    });
  });

  describe("createDraft", () => {
    const input = {
      generationId: RUN,
      content: validContent(),
      sourceHash: HASH,
      model: "m",
      promptVersion: "p1",
      schemaVersion: "s1",
      inputTokens: 100,
      outputTokens: 50,
      latencyMs: 1500.4,
    };

    it("calls the RPC with the documented parameter names, and no employee id (the database takes it from the run)", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ json: RUN }]);
      expect(await client.admin.createDraft(input)).toEqual({ ok: true, insightId: RUN });
      expect(calls[0].url).toBe("http://kong:8000/rest/v1/rpc/create_ai_insight_draft");
      expect(calls[0].body).toEqual({
        p_generation_id: RUN,
        p_content: validContent(),
        p_source_hash: HASH,
        p_model: "m",
        p_prompt_version: "p1",
        p_schema_version: "s1",
        p_input_tokens: 100,
        p_output_tokens: 50,
        p_latency_ms: 1500,
      });
      expect(Object.keys(calls[0].body as object)).not.toContain("p_employee_id");
    });

    it("passes unknown token counts as null", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ json: RUN }]);
      await client.admin.createDraft({ ...input, inputTokens: null, outputTokens: null });
      expect(calls[0].body).toMatchObject({ p_input_tokens: null, p_output_tokens: null });
    });

    it.each(["AI001", "AI002", "AI003", "AI004", "AI005", "23514", "23505"])("returns the database error code %s, and nothing else from the body", async (code) => {
      const { client } = setup(NEW_STYLE, [{ status: 400, json: { code, message: "SECRET-ROW-DATA", details: "SECRET-DETAIL" } }]);
      const result = await client.admin.createDraft(input);
      expect(result).toEqual({ ok: false, sqlState: code });
      expect(JSON.stringify(result)).not.toContain("SECRET");
    });

    it("returns a null state for an error without a usable code, and for an unexpected success body", async () => {
      expect(await setup(NEW_STYLE, [{ status: 500, text: "<html>" }]).client.admin.createDraft(input)).toEqual({ ok: false, sqlState: null });
      expect(await setup(NEW_STYLE, [{ json: { not: "a uuid" } }]).client.admin.createDraft(input)).toEqual({ ok: false, sqlState: null });
    });

    it("rejects an invalid generation id or hash before any request", async () => {
      const { client, calls } = setup(NEW_STYLE, [{ json: RUN }]);
      await expect(client.admin.createDraft({ ...input, generationId: "x" })).rejects.toMatchObject({ code: "invalid_identifier" });
      await expect(client.admin.createDraft({ ...input, sourceHash: "v1:bad" })).rejects.toMatchObject({ code: "invalid_identifier" });
      expect(calls).toHaveLength(0);
    });
  });
});

describe("failures never carry the server's text", () => {
  it("a RestError holds only the status and the code", async () => {
    const { client } = setup(NEW_STYLE, [{ status: 400, json: { code: "23514", message: "new row for relation violates check constraint SECRET-FEEDBACK", details: "Failing row contains (SECRET-FEEDBACK)" } }]);
    const error = await client.admin.startRun(EMP, MGR, LIMITS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RestError);
    expect(JSON.stringify(error)).not.toContain("SECRET");
    expect(String((error as Error).message)).not.toContain("SECRET");
    expect(String((error as Error).stack)).not.toContain("SECRET");
  });

  it("a network failure drops the original error, which might name the URL or a header", async () => {
    const { client } = setup(NEW_STYLE, [{ throws: new Error("connect ECONNREFUSED http://kong:8000 apikey=sb_secret_test_not_real") }]);
    const error = (await client.admin.startRun(EMP, MGR, LIMITS).catch((e: unknown) => e)) as RestError;
    expect(error).toMatchObject({ status: 0, code: "network" });
    expect(`${error.message} ${error.stack}`).not.toContain("sb_secret_test_not_real");
  });

  it("a request that is still waiting after 50 ms is not given up on (the 10 s limit itself is tested with fake timers below)", async () => {
    const { client } = setup(NEW_STYLE, [{ hangs: true }]);
    const pending = client.admin.startRun(EMP, MGR, LIMITS);
    const outcome = await Promise.race([pending.then(() => "resolved", (e: RestError) => e.code), new Promise((resolve) => setTimeout(() => resolve("still waiting"), 50))]);
    expect(outcome).toBe("still waiting");
  });

  it("an unparseable success body is an error, not a silent null", async () => {
    const { client } = setup(NEW_STYLE, [{ status: 200, text: "<html>proxy error</html>" }]);
    await expect(client.admin.startRun(EMP, MGR, LIMITS)).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ---------------------------------------------------------------------------
// The 10 second limit on every database and auth request. The whole time budget
// (generation-limits.ts: the reply is due 100 s after the request starts) rests on
// it, so it is tested with fake timers: the clock is moved, nothing really waits.
// ---------------------------------------------------------------------------
describe("the per-request time limit", () => {
  afterEach(() => vi.useRealTimers());

  const SECRETS = ["sb_secret_test_not_real", "sb_publishable_test", TOKEN, "SECRET-BODY-MARKER", "http://kong:8000", "kong"];

  /**
   * A fetch that never answers on its own. When aborted it fails with a message that names a
   * key, a token, a URL and a body, as a real network error might. `mode` is where it hangs:
   * before any headers arrive, or after a 200 status while the body is being read.
   */
  function hangingFetch(mode: "headers" | "body") {
    const seen: { signal: AbortSignal | null; calls: number } = { signal: null, calls: 0 };
    const abortMessage = `aborted http://kong:8000/rest/v1 apikey=sb_secret_test_not_real Bearer ${TOKEN} SECRET-BODY-MARKER`;
    const never = (signal: AbortSignal) =>
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error(abortMessage))));
    const fetchFn: RestFetch = (_url, init) => {
      seen.signal = init.signal;
      seen.calls += 1;
      if (mode === "headers") return never(init.signal);
      return Promise.resolve({ status: 200, headers: { get: () => null }, text: () => never(init.signal) });
    };
    return { fetchFn, seen };
  }

  type Client = ReturnType<typeof createRestClient>;
  const OPERATIONS: Array<[string, (client: Client) => Promise<unknown>]> = [
    ["authenticate", (c) => c.authenticate(TOKEN)],
    ["getCaller", (c) => c.forUser(TOKEN).getCaller(MGR)],
    ["getEmployee", (c) => c.forUser(TOKEN).getEmployee(EMP)],
    ["getSnapshot", (c) => c.forUser(TOKEN).getSnapshot(EMP)],
    ["findReusableInsight", (c) => c.forUser(TOKEN).findReusableInsight(EMP, HASH)],
    ["startRun", (c) => c.admin.startRun(EMP, MGR, LIMITS)],
    ["recordProviderRequests", (c) => c.admin.recordProviderRequests(RUN, 2)],
    ["failRun", (c) => c.admin.failRun(RUN, { errorCode: "internal_error" })],
  ];

  it("is 10 seconds", () => {
    expect(REST_REQUEST_TIMEOUT_MS).toBe(10_000);
  });

  describe.each([["headers"], ["body"]] as const)("a request that hangs before the %s arrive", (mode) => {
    it.each(OPERATIONS)("%s is aborted at exactly the limit, with a sanitized timeout error and no retry", async (_name, operation) => {
      vi.useFakeTimers();
      const { fetchFn, seen } = hangingFetch(mode);
      const outcome = operation(createRestClient(NEW_STYLE, fetchFn)).then(
        () => "resolved",
        (error: unknown) => error,
      );

      // One millisecond short of the limit: still waiting, not aborted, one timer pending.
      await vi.advanceTimersByTimeAsync(REST_REQUEST_TIMEOUT_MS - 1);
      expect(seen.signal?.aborted).toBe(false);
      expect(vi.getTimerCount()).toBe(1);

      // The limit itself: aborted, and the call fails with the adapter's own error.
      await vi.advanceTimersByTimeAsync(1);
      expect(seen.signal?.aborted).toBe(true);
      const error = (await outcome) as RestError;
      expect(error).toBeInstanceOf(RestError);
      expect(error).toMatchObject({ name: "RestError", status: 0, code: "timeout", message: "rest request failed" });

      // Nothing from the aborted request survives: not its message, key, token, URL or body.
      const everything = `${error.message} ${error.name} ${error.stack ?? ""} ${JSON.stringify(error)} ${String(error.cause ?? "")}`;
      for (const secret of SECRETS) expect(everything, secret).not.toContain(secret);

      // No timer is left behind, and the adapter did not try again.
      expect(vi.getTimerCount()).toBe(0);
      expect(seen.calls).toBe(1);
    });
  });

  it("createDraft turns a timeout into a plain failure, with the code a caller can recognise and nothing else", async () => {
    vi.useFakeTimers();
    const { fetchFn, seen } = hangingFetch("headers");
    const result = createRestClient(NEW_STYLE, fetchFn).admin.createDraft({
      generationId: RUN,
      content: validContent(),
      sourceHash: HASH,
      model: "test-model-not-real",
      promptVersion: "p1",
      schemaVersion: "s1",
      inputTokens: 1,
      outputTokens: 1,
      latencyMs: 5,
    });
    await vi.advanceTimersByTimeAsync(REST_REQUEST_TIMEOUT_MS - 1);
    expect(seen.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.signal?.aborted).toBe(true);
    const settled = await result;
    expect(settled).toEqual({ ok: false, sqlState: "timeout" });
    for (const secret of SECRETS) expect(JSON.stringify(settled), secret).not.toContain(secret);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a request that answers in time leaves no timer running", async () => {
    vi.useFakeTimers();
    const { client } = setup(NEW_STYLE, [{ json: { id: MGR } }]);
    expect(await client.authenticate(TOKEN)).toEqual({ userId: MGR });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a request that fails fast is not mistaken for a timeout", async () => {
    vi.useFakeTimers();
    const { client } = setup(NEW_STYLE, [{ throws: new TypeError("fetch failed") }]);
    await expect(client.admin.recordProviderRequests(RUN, 1)).rejects.toMatchObject({ status: 0, code: "network" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

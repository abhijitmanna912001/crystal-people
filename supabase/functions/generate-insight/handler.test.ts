// @vitest-environment node
import { describe, expect, it } from "vitest";

import { FAKE_API_KEY, INJECTION_FEEDBACK, rawSnapshot, REVIEWS, SNAPSHOT_HASH, validContent } from "../_shared/testing/fixtures.ts";
import {
  completedBody,
  contentBody,
  failedBody,
  incompleteBody,
  okStep,
  refusalBody,
} from "../_shared/testing/mock-openai.ts";
import {
  COOLDOWN_SECONDS,
  DAILY_CAP,
  GENERATION_DEADLINE_MS,
  handleRequest,
  MAX_BODY_BYTES,
  STALE_RUN_SECONDS,
  type LogEvent,
} from "./handler.ts";
import { API_ERROR_CODES, parseGenerateReply } from "../_shared/generate-contract.ts";
import { CLEANUP_RESERVE_MS, REST_REQUEST_TIMEOUT_MS } from "../_shared/generation-limits.ts";
import { RestError } from "./supabase-rest.ts";
import { contentFor, IDS, makeHarness, post, read, SERVICE_KEY, T0, TOKEN, type Harness, type World } from "./testing/harness.ts";

async function run(world: Partial<World> = {}, request: Request = post()) {
  const harness = makeHarness(world);
  const response = await handleRequest(request, harness.deps);
  return { ...harness, response, body: await read(response) };
}

const NO_DOWNSTREAM = ["getCaller", "getEmployee", "getSnapshot", "startRun", "createDraft"];

function untouched(calls: string[], names: string[] = NO_DOWNSTREAM): void {
  for (const name of names) expect(calls.filter((c) => c.startsWith(name)), name).toEqual([]);
}

describe("the successful path", () => {
  it("creates a draft and answers 201 with only the insight id", async () => {
    const r = await run();
    expect(r.response.status).toBe(201);
    expect(r.body).toEqual({ insightId: IDS.insight, cached: false, requestId: "req-1" });
  });

  it("runs the steps in the documented order", async () => {
    const r = await run();
    expect(r.calls).toEqual([
      "authenticate",
      "getCaller",
      "getEmployee",
      "getSnapshot",
      `findReusableInsight:${SNAPSHOT_HASH}`,
      "startRun",
      "recordProviderRequests",
      "createDraft",
    ]);
  });

  it("answers with no-store caching and the request id header", async () => {
    const r = await run();
    expect(r.response.headers.get("cache-control")).toBe("no-store");
    expect(r.response.headers.get("x-request-id")).toBe("req-1");
    expect(r.response.headers.get("content-type")).toBe("application/json");
    expect(r.response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("starts the run for this employee, requested by the manager's employee id", async () => {
    const r = await run();
    expect(r.startedRuns).toEqual([
      {
        employeeId: IDS.employee,
        requestedBy: IDS.manager,
        limits: { cooldownSeconds: COOLDOWN_SECONDS, dailyCap: DAILY_CAP, staleSeconds: STALE_RUN_SECONDS },
      },
    ]);
  });

  it("saves exactly what the model produced, with the snapshot's hash, model and usage", async () => {
    const r = await run();
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0]).toMatchObject({
      generationId: IDS.run,
      content: validContent(),
      sourceHash: SNAPSHOT_HASH,
      model: "test-model-not-real",
      promptVersion: "insight-prompt-v1",
      schemaVersion: "insight-v1",
      inputTokens: 900,
      outputTokens: 700,
    });
  });

  it("sends the documented request to the configured base URL, with the key only as a bearer token", async () => {
    const r = await run();
    expect(r.openaiCalls).toHaveLength(1);
    const call = r.openaiCalls[0];
    expect(call.url).toBe("https://api.openai.com/v1/responses");
    expect(call.headers.Authorization).toBe(`Bearer ${FAKE_API_KEY}`);
    expect(call.body).toMatchObject({ model: "test-model-not-real", store: false });
    expect((call.body.text as { format: { strict: boolean; type: string } }).format).toMatchObject({ type: "json_schema", strict: true });
    expect(JSON.stringify(call.body)).not.toContain(FAKE_API_KEY);
  });

  it("sends OpenAI a hash of the manager as safety_identifier, never the id itself", async () => {
    const r = await run();
    expect(r.safetyIds).toEqual([IDS.manager]);
    expect(r.openaiCalls[0].body.safety_identifier).toBe("m_testhash0123456789abcdef");
    expect(JSON.stringify(r.openaiCalls[0].body)).not.toContain(IDS.manager);
    expect(JSON.stringify(r.openaiCalls[0].body)).not.toContain(IDS.employee);
  });

  it("uses the provider model and URL it is configured with", async () => {
    const r = await run({
      provider: { ok: true, value: { apiKey: FAKE_API_KEY, model: "gpt-6-luna", baseUrl: "http://127.0.0.1:54399" } },
    });
    expect(r.openaiCalls[0].url).toBe("http://127.0.0.1:54399/v1/responses");
    expect(r.openaiCalls[0].body.model).toBe("gpt-6-luna");
  });

  it("records the model OpenAI reports it used", async () => {
    const r = await run({ openai: [okStep(contentBody(validContent(), { model: "test-model-snapshot-2026" }))] });
    expect(r.drafts[0].model).toBe("test-model-snapshot-2026");
  });

  it("accepts a lower-case or upper-case employee id and uses the lower-case form", async () => {
    const r = await run({}, post({ employeeId: IDS.employee.toUpperCase() }));
    expect(r.response.status).toBe(201);
    expect(r.startedRuns[0].employeeId).toBe(IDS.employee);
  });
});

describe("method and authentication (nothing else is learned first)", () => {
  it.each(["GET", "PUT", "DELETE", "PATCH"])("%s is refused", async (method) => {
    const r = await run({}, post({}, { method }));
    expect(r.response.status).toBe(400);
    expect(r.body.error).toBe("invalid_request");
    expect(r.response.headers.get("allow")).toBe("POST");
    expect(r.calls).toEqual([]);
  });

  it.each([
    ["no Authorization header", { token: null }],
    ["a Basic scheme", { authorization: "Basic dXNlcjpwYXNz" }],
    ["a bare token", { authorization: TOKEN }],
    ["an empty bearer", { authorization: "Bearer " }],
    ["a bearer with a space in it", { authorization: "Bearer abc def" }],
    ["a bearer with characters outside the token alphabet", { authorization: "Bearer abc;x=y" }],
    ["an over-long token", { authorization: `Bearer ${"a".repeat(5000)}` }],
  ] as const)("%s gives 401 and nothing else happens", async (_name, options) => {
    const r = await run({}, post({ employeeId: IDS.employee }, options));
    expect(r.response.status).toBe(401);
    expect(r.body).toEqual({ error: "unauthenticated", requestId: "req-1" });
    expect(r.calls.filter((c) => c !== "authenticate")).toEqual([]);
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("gives 401 when the auth server says the token is invalid, expired or anonymous", async () => {
    const r = await run({ authenticated: null });
    expect(r.response.status).toBe(401);
    expect(r.calls).toEqual(["authenticate"]);
  });

  it("gives a safe 500 when the auth server can not be reached, and leaks nothing", async () => {
    const r = await run({ authenticated: "throws" });
    expect(r.response.status).toBe(500);
    expect(r.body).toEqual({ error: "internal_error", requestId: "req-1" });
    expect(JSON.stringify(r.body)).not.toContain("unreachable");
  });
});

describe("the request body", () => {
  const bad: Array<[string, Parameters<typeof post>[1], unknown]> = [
    ["not JSON", { rawBody: "{nope" }, undefined],
    ["an empty body", { rawBody: "" }, undefined],
    ["a JSON array", { rawBody: "[]" }, undefined],
    ["a JSON string", { rawBody: '"x"' }, undefined],
    ["null", { rawBody: "null" }, undefined],
    ["no employeeId", {}, {}],
    ["a non-UUID employeeId", {}, { employeeId: "emp-001" }],
    ["an employeeId that is a number", {}, { employeeId: 7 }],
    ["an employeeId with an injection attempt", {}, { employeeId: `${IDS.employee}&role=eq.manager` }],
    ["a force flag (there is no way to skip the cache)", {}, { employeeId: IDS.employee, force: true }],
    ["a force flag set to false", {}, { employeeId: IDS.employee, force: false }],
    ["an extra field (a role claim)", {}, { employeeId: IDS.employee, role: "manager" }],
    ["an extra field (a user id)", {}, { employeeId: IDS.employee, userId: IDS.manager }],
    ["a non-JSON content type", { contentType: "text/plain" }, { employeeId: IDS.employee }],
    ["no content type", { contentType: null }, { employeeId: IDS.employee }],
    ["a declared length over the limit", { contentLength: MAX_BODY_BYTES + 1 }, { employeeId: IDS.employee }],
  ];

  it.each(bad)("%s gives 400 before any database read", async (_name, options, body) => {
    const r = await run({}, post(body, options));
    expect(r.response.status).toBe(400);
    expect(r.body).toEqual({ error: "invalid_request", requestId: "req-1" });
    expect(r.calls).toEqual(["authenticate"]);
  });

  it("gives 400 for a body longer than the limit", async () => {
    const r = await run({}, post(undefined, { rawBody: JSON.stringify({ employeeId: IDS.employee, pad: "x".repeat(MAX_BODY_BYTES) }) }));
    expect(r.response.status).toBe(400);
  });

  it("accepts exactly an employeeId", async () => {
    expect((await run({}, post({ employeeId: IDS.employee }))).response.status).toBe(201);
  });
});

describe("independent role and target verification", () => {
  it("refuses a login with no employee record (403)", async () => {
    const r = await run({ caller: null });
    expect(r.response.status).toBe(403);
    expect(r.body).toEqual({ error: "forbidden", requestId: "req-1" });
    untouched(r.calls, ["getEmployee", "getSnapshot", "startRun", "createDraft"]);
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("refuses an employee (403), even though they are signed in", async () => {
    const r = await run({ caller: { id: IDS.employee, role: "employee" } });
    expect(r.response.status).toBe(403);
    untouched(r.calls, ["getEmployee", "getSnapshot", "startRun", "createDraft"]);
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("takes the role from the database, never from the token's own claims", async () => {
    // A token that CLAIMS manager, for a user the database says is an employee.
    const claims = btoa(JSON.stringify({ role: "manager", user_metadata: { role: "manager" }, app_metadata: { role: "manager" } }));
    const r = await run({ caller: { id: IDS.employee, role: "employee" } }, post({ employeeId: IDS.employee }, { token: `h.${claims}.s` }));
    expect(r.response.status).toBe(403);
  });

  it("answers an unknown, a hidden and a manager target identically (404)", async () => {
    const unknown = await run({}, post({ employeeId: "99999999-9999-4999-8999-999999999999" }));
    const manager = await run({}, post({ employeeId: IDS.otherManager }));
    const hidden = await run({ employees: { [IDS.employee]: null } });
    for (const r of [unknown, manager, hidden]) {
      expect(r.response.status).toBe(404);
      expect(r.body).toEqual({ error: "not_found", requestId: "req-1" });
      untouched(r.calls, ["getSnapshot", "startRun", "createDraft"]);
      expect(r.openaiCalls).toHaveLength(0);
    }
  });

  it("checks the caller before the target, so an employee learns nothing about targets", async () => {
    const r = await run({ caller: { id: IDS.employee, role: "employee" } }, post({ employeeId: "99999999-9999-4999-8999-999999999999" }));
    expect(r.response.status).toBe(403);
  });
});

describe("provider configuration", () => {
  it.each(["missing_api_key", "invalid_api_key", "missing_model", "invalid_model", "invalid_base_url", "supabase_config"] as const)(
    "%s gives 500 not_configured, names the setting only in the log, and sends nothing",
    async (problem) => {
      const r = await run({ provider: { ok: false, problem } });
      expect(r.response.status).toBe(500);
      expect(r.body).toEqual({ error: "not_configured", requestId: "req-1" });
      expect(r.logs[0].errorCode).toBe(problem);
      untouched(r.calls, ["getSnapshot", "startRun", "createDraft"]);
      expect(r.openaiCalls).toHaveLength(0);
    },
  );

  it("reports a configuration problem only to an authorized manager", async () => {
    const r = await run({ provider: { ok: false, problem: "missing_api_key" }, authenticated: null });
    expect(r.body.error).toBe("unauthenticated");
  });
});

describe("minimum reviews", () => {
  it.each([
    ["no reviews", { hash: null, reviews: [] }],
    ["one review", rawSnapshot(REVIEWS.slice(0, 1))],
    ["a null hash with reviews", { hash: null, reviews: REVIEWS }],
  ])("%s gives 422 insufficient_history", async (_name, snapshot) => {
    const r = await run({ snapshot });
    expect(r.response.status).toBe(422);
    expect(r.body).toEqual({ error: "insufficient_history", requestId: "req-1" });
    untouched(r.calls, ["startRun", "createDraft", "findReusableInsight"]);
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("allows exactly two reviews", async () => {
    const r = await run({ snapshot: rawSnapshot(REVIEWS.slice(0, 2)), openai: [okStep(contentBody(contentFor(() => undefined)))] });
    // Evidence in the fixture content cites months beyond these two, so the model output is rejected:
    // what matters here is that two reviews pass the gate and the model IS called.
    expect(r.openaiCalls.length).toBeGreaterThan(0);
  });

  it.each([null, "x", {}, { hash: "v1:short", reviews: [] }])("treats a malformed snapshot %j as an internal error, not a valid insight", async (snapshot) => {
    const r = await run({ snapshot });
    expect(r.response.status).toBe(500);
    expect(r.body.error).toBe("internal_error");
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("sends the model only the snapshot's reviews (the latest 12 are the database's job)", async () => {
    const r = await run();
    const message = (r.openaiCalls[0].body.input as Array<{ content: string }>)[0].content;
    for (const review of REVIEWS) expect(message).toContain(review.month);
  });
});

describe("hash-based caching", () => {
  it("returns the existing insight for the same reviews, with no model call and no run", async () => {
    const r = await run({ reusable: { id: IDS.cached } });
    expect(r.response.status).toBe(200);
    expect(r.body).toEqual({ insightId: IDS.cached, cached: true, requestId: "req-1" });
    untouched(r.calls, ["startRun", "recordProviderRequests", "createDraft"]);
    expect(r.openaiCalls).toHaveLength(0);
  });

  it("looks the insight up by the snapshot's own hash", async () => {
    const r = await run({ reusable: { id: IDS.cached } });
    expect(r.calls).toContain(`findReusableInsight:${SNAPSHOT_HASH}`);
  });

  it("a cached answer costs nothing against the cooldown or the daily cap: it never starts a run, so the limits are never asked", async () => {
    const r = await run({ reusable: { id: IDS.cached }, startRun: "daily_cap" });
    expect(r.response.status).toBe(200);
    expect(r.startedRuns).toEqual([]);
  });
  it("only asks the cache question once the caller, target and reviews are checked", async () => {
    const r = await run({ reusable: { id: IDS.cached } });
    expect(r.calls.indexOf(`findReusableInsight:${SNAPSHOT_HASH}`)).toBeGreaterThan(r.calls.indexOf("getSnapshot"));
  });
});
describe("duplicate-run protection and stale-run recovery", () => {
  it("refuses with 409 while a run for the employee is going, and calls no model", async () => {
    const r = await run({ startRun: "in_progress" });
    expect(r.response.status).toBe(409);
    expect(r.body).toEqual({ error: "generation_in_progress", requestId: "req-1" });
    expect(r.openaiCalls).toHaveLength(0);
    expect(r.failedRuns).toEqual([]);
    untouched(r.calls, ["recordProviderRequests", "createDraft"]);
  });
  it("passes the stale-run limit to the database, which does the recovery in the same transaction", async () => {
    const r = await run();
    expect(r.startedRuns[0].limits.staleSeconds).toBe(STALE_RUN_SECONDS);
    // The handler itself never fails another request's run.
    expect(r.failedRuns).toEqual([]);
  });
  it("logs that a dead run was recovered, and carries on", async () => {
    const r = await run({ recovered: true });
    expect(r.response.status).toBe(201);
    expect(r.logs.at(-1)).toMatchObject({ outcome: "created", recoveredRun: true });
  });
  it("logs a recovery even when the request is then refused", async () => {
    const r = await run({ recovered: true, startRun: { cooldown: 5 } });
    expect(r.response.status).toBe(429);
    expect(r.logs.at(-1)).toMatchObject({ recoveredRun: true });
  });
  it("lets only one of two simultaneous requests reach the model", async () => {
    const harness = makeHarness();
    const [a, b] = await Promise.all([handleRequest(post(), harness.deps), handleRequest(post(), harness.deps)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(harness.openaiCalls).toHaveLength(1);
    expect(harness.drafts).toHaveLength(1);
  });
  it("allows a new run once the earlier one has failed", async () => {
    const harness = makeHarness({ openai: [okStep(refusalBody())] });
    expect((await handleRequest(post(), harness.deps)).status).toBe(502);
    expect(harness.world.running).toBe(false);
  });
  it("answers 404 if the database says the target is not a valid one by the time the run starts", async () => {
    const r = await run({ startRun: "invalid_target" });
    expect(r.response.status).toBe(404);
    expect(r.openaiCalls).toHaveLength(0);
  });
});
describe("cost controls", () => {
  it("passes the agreed limits to the database: 60 s cooldown, 30 a day, 180 s stale-run recovery", async () => {
    expect([COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS]).toEqual([60, 30, 180]);
    const r = await run();
    expect(r.startedRuns[0].limits).toEqual({ cooldownSeconds: 60, dailyCap: 30, staleSeconds: 180 });
  });
  it("refuses within the per-employee cooldown, telling the caller how long to wait", async () => {
    const r = await run({ startRun: { cooldown: 40 } });
    expect(r.response.status).toBe(429);
    expect(r.body).toEqual({ error: "rate_limited", reason: "cooldown", retryAfterSeconds: 40, requestId: "req-1" });
    expect(r.response.headers.get("retry-after")).toBe("40");
    expect(r.openaiCalls).toHaveLength(0);
    untouched(r.calls, ["recordProviderRequests", "createDraft"]);
  });
  it("refuses at the daily cap, without a retry time", async () => {
    const r = await run({ startRun: "daily_cap" });
    expect(r.response.status).toBe(429);
    expect(r.body).toEqual({ error: "rate_limited", reason: "daily_cap", requestId: "req-1" });
    expect(r.response.headers.get("retry-after")).toBeNull();
    expect(r.openaiCalls).toHaveLength(0);
  });
  it("makes no provider call for any refused start", async () => {
    for (const startRun of ["in_progress", "daily_cap", "invalid_target", { cooldown: 1 }] as const) {
      expect((await run({ startRun })).openaiCalls).toHaveLength(0);
    }
  });
  it("records how many provider requests a run made, before saving the draft", async () => {
    const r = await run();
    expect(r.recordedRequests).toEqual([{ runId: IDS.run, count: 1 }]);
    expect(r.calls.indexOf("recordProviderRequests")).toBeLessThan(r.calls.indexOf("createDraft"));
  });
  it("still saves the draft when recording the request count fails", async () => {
    const r = await run({ recordRequestsThrows: true });
    expect(r.response.status).toBe(201);
    expect(r.drafts).toHaveLength(1);
  });
  it("counts a failed run's provider requests on the failed run", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(r.failedRuns[0].details.providerRequests).toBe(1);
  });
  it("counts a failed run like any other: the failure is recorded, nothing refunds the attempt", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(r.startedRuns).toHaveLength(1);
    expect(r.failedRuns).toHaveLength(1);
  });
  it("sends one provider request for a normal run, and the number it really made when it repairs", async () => {
    const r = await run();
    expect(r.openaiCalls).toHaveLength(1);
  });
});
describe("model and provider failures", () => {
  it("a refusal gives 502 invalid_model_output, fails the run with its code and usage, and saves nothing", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(r.response.status).toBe(502);
    expect(r.body).toEqual({ error: "invalid_model_output", requestId: "req-1" });
    expect(r.drafts).toEqual([]);
    expect(r.failedRuns).toHaveLength(1);
    expect(r.failedRuns[0]).toMatchObject({
      runId: IDS.run,
      details: { errorCode: "model_refusal", model: "test-model-not-real", promptVersion: "insight-prompt-v1", inputTokens: 900 },
    });
    expect(r.openaiCalls).toHaveLength(1);
  });

  it("an incomplete reply gives 502 and is not repaired", async () => {
    const r = await run({ openai: [okStep(incompleteBody("max_output_tokens")), okStep(contentBody(validContent()))] });
    expect(r.response.status).toBe(502);
    expect(r.failedRuns[0].details.errorCode).toBe("response_incomplete");
    expect(r.openaiCalls).toHaveLength(1);
  });

  it("a content-filter stop gives 502", async () => {
    const r = await run({ openai: [okStep(incompleteBody("content_filter"))] });
    expect(r.failedRuns[0].details.errorCode).toBe("content_filtered");
    expect(r.body.error).toBe("invalid_model_output");
  });

  it("invalid output is repaired once, then saved", async () => {
    const bad = contentFor((c) => (c.summary = "The employee scored 4/5."));
    const r = await run({ openai: [okStep(contentBody(bad)), okStep(contentBody(validContent()))] });
    expect(r.response.status).toBe(201);
    expect(r.openaiCalls).toHaveLength(2);
    expect(r.drafts).toHaveLength(1);
    // Both requests' tokens are recorded.
    expect(r.drafts[0].inputTokens).toBe(1800);
    expect(r.failedRuns).toEqual([]);
  });

  it("output that is still invalid after the one repair gives 502 and fails the run", async () => {
    const bad = contentFor((c) => (c.summary = "The employee scored 4/5."));
    const r = await run({ openai: [okStep(contentBody(bad))] });
    expect(r.response.status).toBe(502);
    expect(r.openaiCalls).toHaveLength(2);
    expect(r.failedRuns[0].details.errorCode).toBe("invalid_content");
    expect(r.drafts).toEqual([]);
  });

  it("evidence that is invented is rejected, never saved", async () => {
    const invented = contentFor((c) => (c.strengths[0].evidence[0] = { month: "2026-01", field: "feedback", quote: "Single-handedly saved the company." }));
    const r = await run({ openai: [okStep(contentBody(invented))] });
    expect(r.response.status).toBe(502);
    expect(r.failedRuns[0].details.errorCode).toBe("evidence_invalid");
    expect(r.drafts).toEqual([]);
  });

  it("repeated provider 5xx errors give 503 upstream_unavailable after the retries", async () => {
    const r = await run({ openai: [{ status: 503, json: { error: { message: "UPSTREAM-LEAK" } } }] });
    expect(r.response.status).toBe(503);
    expect(r.body).toEqual({ error: "upstream_unavailable", requestId: "req-1" });
    expect(r.openaiCalls).toHaveLength(3);
    expect(r.failedRuns[0].details.errorCode).toBe("http_5xx");
    expect(JSON.stringify(r.body)).not.toContain("UPSTREAM-LEAK");
  });

  it("a provider 429 is retried with backoff and can succeed", async () => {
    const r = await run({ openai: [{ status: 429, json: {}, headers: { "retry-after": "2" } }, okStep(contentBody(validContent()))] });
    expect(r.response.status).toBe(201);
    expect(r.openaiCalls).toHaveLength(2);
    expect(r.clock.t).toBeGreaterThanOrEqual(T0 + 2000);
  });

  it("a provider 401 (a wrong key) gives 500 not_configured, never retried", async () => {
    const r = await run({ openai: [{ status: 401, json: { error: { message: `Incorrect API key ${FAKE_API_KEY}` } } }] });
    expect(r.response.status).toBe(500);
    expect(r.body.error).toBe("not_configured");
    expect(r.openaiCalls).toHaveLength(1);
    expect(r.failedRuns[0].details.errorCode).toBe("http_401");
    expect(JSON.stringify(r.body)).not.toContain(FAKE_API_KEY);
  });

  it("a provider quota error is not retried and gives 503", async () => {
    const r = await run({ openai: [{ status: 429, json: { error: { code: "insufficient_quota", message: "x" } } }] });
    expect(r.response.status).toBe(503);
    expect(r.failedRuns[0].details.errorCode).toBe("quota_exceeded");
    expect(r.openaiCalls).toHaveLength(1);
  });

  it("a malformed reply gives 502 and fails the run", async () => {
    const r = await run({ openai: [okStep({ id: "x" })] });
    expect(r.response.status).toBe(502);
    expect(r.failedRuns[0].details.errorCode).toBe("malformed_response");
  });

  it("a failed run reported by the API gives 503", async () => {
    const r = await run({ openai: [okStep(failedBody("invalid_prompt"))] });
    expect(r.response.status).toBe(503);
    expect(r.failedRuns[0].details.errorCode).toBe("response_failed");
  });

  it("records the elapsed time on a failed run", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(typeof r.failedRuns[0].details.latencyMs).toBe("number");
  });

  it("never sends the refusal text or any model output to the caller", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(JSON.stringify(r.body)).not.toContain("cannot assist");
  });
});

describe("the time budget: one deadline for the whole request", () => {
  /** A world where each provider call spends `spend[i]` ms of fake time, and starts are recorded relative to T0. */
  function timedWorld(world: Partial<World>, spend: number[]) {
    const h = makeHarness(world);
    const starts: number[] = [];
    const inner = h.deps.fetchFn;
    h.deps.fetchFn = (url, init) => {
      starts.push(h.clock.t - T0);
      h.clock.t += spend[Math.min(starts.length - 1, spend.length - 1)];
      return inner(url, init);
    };
    return { h, starts };
  }
  const bad = () => contentFor((c) => (c.summary = "The employee scored 4/5."));

  it("is 80 seconds from the start of the request", () => {
    expect(GENERATION_DEADLINE_MS).toBe(80_000);
  });

  it("counts time spent before the model: if the reads used the budget, no run is created and no model call is made", async () => {
    const h = makeHarness();
    const authenticate = h.deps.authenticate;
    h.deps.authenticate = async (token) => {
      h.clock.t += GENERATION_DEADLINE_MS - 5_000; // 5 s left: too little for a run start and a model call
      return authenticate(token);
    };
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(503);
    expect(await read(response)).toEqual({ error: "upstream_unavailable", requestId: "req-1" });
    // Nothing was started, so nothing needs cleaning up and no cooldown or daily-cap slot is used.
    expect(h.startedRuns).toEqual([]);
    expect(h.calls).not.toContain("startRun");
    expect(h.failedRuns).toEqual([]);
    expect(h.openaiCalls).toHaveLength(0);
    expect(h.world.running).toBe(false);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ httpStatus: 503, errorCode: "deadline_exceeded" });
    expect(h.logs[0].generationId).toBeUndefined();
  });

  it("starts a run when there is just enough time for a model call afterwards, and not when there is one millisecond less", async () => {
    const need = REST_REQUEST_TIMEOUT_MS + 10_000; // the run start itself may take 10 s, then a 10 s model slice
    for (const [left, expected] of [[need, 201], [need - 1, 503]] as const) {
      const h = makeHarness();
      const authenticate = h.deps.authenticate;
      h.deps.authenticate = async (token) => {
        h.clock.t += GENERATION_DEADLINE_MS - left;
        return authenticate(token);
      };
      expect((await handleRequest(post(), h.deps)).status, `${left} ms left`).toBe(expected);
      expect(h.startedRuns).toHaveLength(expected === 201 ? 1 : 0);
    }
  });

  it("an initial request that uses most of the budget gets no retry, and the run ends failed, not running", async () => {
    const { h, starts } = timedWorld({ openai: [{ status: 503, json: {} }, okStep(contentBody(validContent()))] }, [71_000]);
    const response = await handleRequest(post(), h.deps);
    expect(starts).toEqual([0]);
    expect(response.status).toBe(503);
    expect(h.failedRuns).toHaveLength(1);
    expect(h.failedRuns[0].details).toMatchObject({ providerRequests: 1 });
    expect(h.world.running).toBe(false);
    expect(h.drafts).toEqual([]);
  });

  it("retries share the deadline: no provider request starts in the last 10 seconds, and the answer comes in time", async () => {
    const { h, starts } = timedWorld({ openai: [{ status: 503, json: {} }] }, [30_000]);
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(503);
    for (const start of starts) expect(start).toBeLessThanOrEqual(GENERATION_DEADLINE_MS - 10_000);
    // Even though a retry may run into the deadline, the handler is not still working long after it.
    expect(h.clock.t - T0).toBeLessThan(GENERATION_DEADLINE_MS + 30_000);
    expect(h.failedRuns).toHaveLength(1);
    expect(h.world.running).toBe(false);
  });

  it("skips the repair when too little time remains: 503, run failed with deadline_exceeded, nothing saved, usage kept", async () => {
    const { h, starts } = timedWorld({ openai: [okStep(contentBody(bad())), okStep(contentBody(validContent()))] }, [75_000]);
    const response = await handleRequest(post(), h.deps);
    const body = await read(response);
    expect(starts).toEqual([0]);
    expect(response.status).toBe(503);
    expect(body).toEqual({ error: "upstream_unavailable", requestId: "req-1" });
    expect(h.failedRuns).toHaveLength(1);
    expect(h.failedRuns[0].details).toMatchObject({ errorCode: "deadline_exceeded", inputTokens: 900, outputTokens: 700, providerRequests: 1 });
    expect(h.calls).not.toContain("createDraft");
    expect(h.calls).not.toContain("recordProviderRequests");
    expect(h.world.running).toBe(false);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ outcome: "upstream_unavailable", httpStatus: 503, errorCode: "deadline_exceeded", providerRequests: 1, repaired: false });
  });

  it("still repairs and saves when there is time (the normal path is unchanged)", async () => {
    const { h, starts } = timedWorld({ openai: [okStep(contentBody(bad())), okStep(contentBody(validContent()))] }, [20_000, 20_000]);
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(201);
    expect(starts).toEqual([0, 20_000]);
    expect(h.drafts).toHaveLength(1);
    expect(h.failedRuns).toEqual([]);
  });

  it("a timeout answer carries only a code and the request id, and the log only approved fields", async () => {
    const { h } = timedWorld({ openai: [okStep(contentBody(bad()))] }, [75_000]);
    const response = await handleRequest(post(), h.deps);
    const text = JSON.stringify([await read(response), h.logs]);
    for (const leak of [FAKE_API_KEY, "scored 4/5", "Bearer", TOKEN]) expect(text).not.toContain(leak);
  });

  it("if marking the timed-out run failed also throws, it still answers safely and tries once more", async () => {
    const { h } = timedWorld({ openai: [okStep(contentBody(bad()))], failRunThrows: true }, [75_000]);
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(500);
    expect(await read(response)).toEqual({ error: "internal_error", requestId: "req-1" });
    expect(h.failedRuns.map((f) => f.details.errorCode)).toEqual(["deadline_exceeded", "internal_error"]);
  });

  it("a timed-out run does not block the next request once it is marked failed (only the cooldown applies)", async () => {
    const { h } = timedWorld({ openai: [okStep(contentBody(bad()))] }, [75_000]);
    await handleRequest(post(), h.deps);
    expect(h.world.running).toBe(false);
    h.world.startRun = { cooldown: 42 };
    const again = await handleRequest(post(), h.deps);
    expect(again.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// The longest a request can take, counted call by call. Every database or auth
// call is a separate sequential round trip that may take REST_REQUEST_TIMEOUT_MS
// and then fail (the real adapter turns a timeout into an error or `ok: false`).
// The OpenAI side is simulated by a fetch that spends fake time.
// ---------------------------------------------------------------------------
type Port = "authenticate" | "getCaller" | "getEmployee" | "getSnapshot" | "findReusableInsight" | "startRun" | "recordProviderRequests" | "createDraft" | "failRun";
type PortBehaviour = Partial<Record<Port, { ms?: number; fails?: boolean }>>;

/** Wraps every port: logs when it was called (ms after T0), spends `ms` of fake time, and optionally fails like a timeout. */
function instrument(h: Harness, behaviour: PortBehaviour) {
  const log: Array<{ port: Port; at: number }> = [];
  const wrap = <A extends unknown[], R>(port: Port, fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      log.push({ port, at: h.clock.t - T0 });
      const b = behaviour[port] ?? {};
      const result = b.fails ? undefined : await fn(...args);
      h.clock.t += b.ms ?? 0;
      if (b.fails) {
        if (port === "createDraft") return { ok: false, sqlState: "timeout" } as R;
        throw new Error("rest request failed");
      }
      return result as R;
    };
  const deps = h.deps;
  deps.authenticate = wrap("authenticate", deps.authenticate);
  const forUser = deps.forUser;
  deps.forUser = (token) => {
    const u = forUser(token);
    return {
      getCaller: wrap("getCaller", u.getCaller),
      getEmployee: wrap("getEmployee", u.getEmployee),
      getSnapshot: wrap("getSnapshot", u.getSnapshot),
      findReusableInsight: wrap("findReusableInsight", u.findReusableInsight),
    };
  };
  deps.admin.startRun = wrap("startRun", deps.admin.startRun);
  deps.admin.recordProviderRequests = wrap("recordProviderRequests", deps.admin.recordProviderRequests);
  deps.admin.createDraft = wrap("createDraft", deps.admin.createDraft);
  deps.admin.failRun = wrap("failRun", deps.admin.failRun);
  return log;
}

/**
 * OpenAI calls: each takes `spend[i]` ms of fake time (the last repeats), measured from T0 in `starts`.
 * Like the real client, a call is aborted at the shared deadline: it never runs past it.
 */
function slowProvider(h: Harness, spend: number[]) {
  const starts: number[] = [];
  const inner = h.deps.fetchFn;
  h.deps.fetchFn = (url, init) => {
    starts.push(h.clock.t - T0);
    const wanted = spend[Math.min(starts.length - 1, spend.length - 1)];
    const latest = T0 + GENERATION_DEADLINE_MS;
    if (h.clock.t + wanted > latest) {
      h.clock.t = latest;
      return Promise.reject(new Error("aborted at the deadline"));
    }
    h.clock.t += wanted;
    return inner(url, init);
  };
  return starts;
}

describe("worst-case timing, call by call", () => {
  const RESPONSE_BY = GENERATION_DEADLINE_MS + CLEANUP_RESERVE_MS;
  const TIMES_OUT = { ms: REST_REQUEST_TIMEOUT_MS, fails: true } as const;
  const AFTER_PROVIDER: PortBehaviour = { recordProviderRequests: TIMES_OUT, createDraft: TIMES_OUT, failRun: TIMES_OUT };
  const bad = () => contentFor((c) => (c.summary = "The employee scored 4/5."));
  const elapsed = (h: Harness) => h.clock.t - T0;
  const names = (log: Array<{ port: Port }>) => log.map((entry) => entry.port);

  it("a successful generation makes 8 sequential calls: 6 before the model, 2 after", async () => {
    const h = makeHarness();
    const log = instrument(h, {});
    expect((await handleRequest(post(), h.deps)).status).toBe(201);
    expect(names(log)).toEqual(["authenticate", "getCaller", "getEmployee", "getSnapshot", "findReusableInsight", "startRun", "recordProviderRequests", "createDraft"]);
  });

  it("every call before the model taking its full 10 s still leaves the model its slice, and the request ends in time", async () => {
    const slow = { ms: REST_REQUEST_TIMEOUT_MS - 1 };
    const h = makeHarness();
    const log = instrument(h, { authenticate: slow, getCaller: slow, getEmployee: slow, getSnapshot: slow, findReusableInsight: slow, startRun: slow });
    const starts = slowProvider(h, [1000]);
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(201);
    expect(starts).toHaveLength(1);
    expect(starts[0]).toBe(6 * (REST_REQUEST_TIMEOUT_MS - 1));
    expect(GENERATION_DEADLINE_MS - starts[0]).toBeGreaterThanOrEqual(2 * REST_REQUEST_TIMEOUT_MS);
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
    expect(log).toHaveLength(8);
  });

  it("an initial provider attempt that runs to the deadline, with every cleanup call timing out, answers within the limit", async () => {
    const h = makeHarness({ openai: [{ status: 503, json: {} }] });
    const log = instrument(h, AFTER_PROVIDER);
    slowProvider(h, [GENERATION_DEADLINE_MS]);
    const response = await handleRequest(post(), h.deps);
    // Marking the run failed timed out too, so the caller gets the generic answer.
    expect(response.status).toBe(500);
    expect(names(log).filter((n) => n === "failRun").length).toBeGreaterThanOrEqual(1);
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("retry exhaustion with every cleanup call timing out answers within the limit", async () => {
    const h = makeHarness({ openai: [{ status: 503, json: {} }] });
    instrument(h, AFTER_PROVIDER);
    const starts = slowProvider(h, [25_000]);
    expect((await handleRequest(post(), h.deps)).status).toBe(500);
    for (const start of starts) expect(start).toBeLessThanOrEqual(GENERATION_DEADLINE_MS - 10_000);
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("a repair that runs to the deadline, with every cleanup call timing out, answers within the limit", async () => {
    const h = makeHarness({ openai: [okStep(contentBody(bad())), { status: 503, json: {} }] });
    instrument(h, AFTER_PROVIDER);
    const starts = slowProvider(h, [30_000, GENERATION_DEADLINE_MS]);
    expect((await handleRequest(post(), h.deps)).status).toBe(500);
    expect(starts[0]).toBe(0);
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("a good answer that arrives just before the deadline, then every database call timing out, answers within the limit", async () => {
    const h = makeHarness();
    const log = instrument(h, AFTER_PROVIDER);
    slowProvider(h, [GENERATION_DEADLINE_MS - 1]);
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(500);
    expect(await read(response)).toEqual({ error: "internal_error", requestId: "req-1" });
    expect(names(log).slice(6)).toContain("createDraft");
    expect(names(log).slice(6)).toContain("failRun");
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("a good answer early in the budget, then every database call timing out, answers within the limit", async () => {
    const h = makeHarness();
    const log = instrument(h, AFTER_PROVIDER);
    slowProvider(h, [1000]);
    expect((await handleRequest(post(), h.deps)).status).toBe(500);
    expect(names(log).slice(6)[0]).toBe("recordProviderRequests");
    expect(elapsed(h)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("a late good answer still saves, but the diagnostic request count is skipped so the reply stays on time", async () => {
    const h = makeHarness();
    const log = instrument(h, {});
    slowProvider(h, [75_000]);
    expect((await handleRequest(post(), h.deps)).status).toBe(201);
    expect(names(log)).not.toContain("recordProviderRequests");
    expect(names(log)).toContain("createDraft");
  });

  it("an early good answer records the request count as before", async () => {
    const h = makeHarness();
    const log = instrument(h, {});
    slowProvider(h, [1000]);
    expect((await handleRequest(post(), h.deps)).status).toBe(201);
    expect(names(log).slice(-2)).toEqual(["recordProviderRequests", "createDraft"]);
  });

  it("a second attempt to mark the run failed is made when there is time, and held back when there is not", async () => {
    const early = makeHarness();
    const earlyLog = instrument(early, { createDraft: TIMES_OUT, failRun: TIMES_OUT });
    slowProvider(early, [1000]);
    await handleRequest(post(), early.deps);
    expect(names(earlyLog).filter((n) => n === "failRun")).toHaveLength(2);

    const late = makeHarness();
    const lateLog = instrument(late, { createDraft: TIMES_OUT, failRun: TIMES_OUT });
    slowProvider(late, [GENERATION_DEADLINE_MS - 1]);
    await handleRequest(post(), late.deps);
    expect(names(lateLog).filter((n) => n === "failRun")).toHaveLength(1);
    expect(elapsed(late)).toBeLessThanOrEqual(RESPONSE_BY);
  });

  it("marking the run failed is always attempted, however late, and at most twice", async () => {
    const h = makeHarness({ openai: [{ status: 503, json: {} }] });
    const log = instrument(h, { failRun: { ms: 1000, fails: true } });
    slowProvider(h, [GENERATION_DEADLINE_MS]);
    await handleRequest(post(), h.deps);
    const attempts = names(log).filter((n) => n === "failRun").length;
    expect(attempts).toBeGreaterThanOrEqual(1);
    expect(attempts).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// start_ai_generation commits in PostgreSQL, but the HTTP reply never reaches the
// function (the 10 s limit fires, or the connection drops). The database now holds a
// `running` row that the function knows nothing about.
//
// How it is simulated: the harness's own startRun does exactly what the database
// does (it records the run and sets `world.running`), and the wrapper then throws
// the adapter's real timeout error instead of returning the answer. That is the
// whole scenario at the handler's boundary, with no change to the harness.
// What this can NOT show is the SQL itself: that a run older than STALE_RUN_SECONDS
// is marked `run_abandoned` and replaced in one transaction is proved against the real
// database by pgTAP 10, tests/integration/generation-controls.test.ts, the runtime
// suite ("abandons a run that has been running far too long") and e2e-ai. Here the
// recovery is represented by the harness's `recovered` flag, which is what
// start_ai_generation reports when it has done that.
// ---------------------------------------------------------------------------
describe("a start_ai_generation reply that is lost after the run was committed", () => {
  /** A harness whose first startRun commits the run and then loses the reply, as a timeout. */
  function withLostStartReply() {
    const h = makeHarness();
    const commitAndLose = h.deps.admin.startRun;
    let lost = true;
    h.deps.admin.startRun = async (employeeId, requestedBy, limits) => {
      const answer = await commitAndLose(employeeId, requestedBy, limits); // the database did its work...
      if (lost) {
        lost = false;
        throw new RestError(0, "timeout"); // ...but the function never hears about it
      }
      return answer;
    };
    return h;
  }

  it("answers a safe 500, with no model call, no draft, no request count, and no attempt to fail a run it has no id for", async () => {
    const h = withLostStartReply();
    const response = await handleRequest(post(), h.deps);
    expect(response.status).toBe(500);
    expect(await read(response)).toEqual({ error: "internal_error", requestId: "req-1" });

    // The database did start a run...
    expect(h.startedRuns).toHaveLength(1);
    expect(h.world.running).toBe(true);
    // ...and nothing else happened.
    expect(h.openaiCalls).toHaveLength(0);
    expect(h.calls.filter((c) => c.startsWith("failRun"))).toEqual([]);
    expect(h.failedRuns).toEqual([]);
    expect(h.calls).not.toContain("createDraft");
    expect(h.calls).not.toContain("recordProviderRequests");
    expect(h.drafts).toEqual([]);
    expect(h.calls.at(-1)).toBe("startRun");
  });

  it("logs one event with the error's class only: no run id, no query, no URL, no key and no token", async () => {
    const h = withLostStartReply();
    const response = await handleRequest(post(), h.deps);
    const text = JSON.stringify([await read(response), h.logs]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ outcome: "internal_error", httpStatus: 500, errorCode: "RestError" });
    expect(h.logs[0].generationId).toBeUndefined();
    for (const leak of [IDS.run, "start_ai_generation", "timeout", TOKEN, SERVICE_KEY, FAKE_API_KEY, "rest request failed"]) {
      expect(text, leak).not.toContain(leak);
    }
  });

  it("the next request, while the orphan run is still within the stale limit, is refused with 409 and calls no model", async () => {
    const h = withLostStartReply();
    await handleRequest(post(), h.deps);
    const again = await handleRequest(post(), h.deps);
    expect(again.status).toBe(409);
    expect(await read(again)).toMatchObject({ error: "generation_in_progress" });
    expect(h.openaiCalls).toHaveLength(0);
    expect(h.drafts).toEqual([]);
    expect(h.failedRuns).toEqual([]);
  });

  it("once the database has recovered the orphan (the harness's `recovered` flag), the next request makes exactly one model call and one draft", async () => {
    const h = withLostStartReply();
    await handleRequest(post(), h.deps);
    // What start_ai_generation does for a run older than the stale limit: mark it failed, then start a new one.
    h.world.running = false;
    h.world.recovered = true;
    const again = await handleRequest(post(), h.deps);
    expect(again.status).toBe(201);
    expect(h.openaiCalls).toHaveLength(1);
    expect(h.drafts).toHaveLength(1);
    expect(h.drafts[0].generationId).toBe(IDS.run);
    expect(h.logs.at(-1)).toMatchObject({ outcome: "created", recoveredRun: true });
    // The orphan is the database's to recover: the function never tried to fail it, so it can not have failed the NEW run by mistake.
    expect(h.failedRuns).toEqual([]);
  });

  it("recovery does not repeat work: across all three requests the model was called once and one draft was saved", async () => {
    const h = withLostStartReply();
    await handleRequest(post(), h.deps); // lost reply
    await handleRequest(post(), h.deps); // refused
    h.world.running = false;
    h.world.recovered = true;
    await handleRequest(post(), h.deps); // recovers and generates
    expect(h.openaiCalls).toHaveLength(1);
    expect(h.drafts).toHaveLength(1);
    expect(h.startedRuns).toHaveLength(3);
  });
});

describe("errors from create_ai_insight_draft", () => {
  it.each([
    ["AI001", 422, "insufficient_history", "insufficient_history", true],
    ["AI002", 409, "source_changed", "source_changed", true],
    ["AI003", 409, "generation_in_progress", "run_not_running", false],
    ["AI004", 404, "not_found", "invalid_target", true],
    ["AI005", 500, "internal_error", "forbidden_context", true],
    ["23514", 502, "invalid_model_output", "invalid_content", true],
    ["23505", 409, "generation_in_progress", "draft_conflict", true],
    ["XX000", 500, "internal_error", "save_failed", true],
    [null, 500, "internal_error", "save_failed", true],
  ] as const)("SQL state %s gives %i %s", async (sqlState, status, error, runCode, marksRun) => {
    const r = await run({ createDraft: { ok: false, sqlState } });
    expect(r.response.status).toBe(status);
    expect(r.body).toEqual({ error, requestId: "req-1" });
    expect(r.failedRuns.map((f) => f.details.errorCode)).toEqual(marksRun ? [runCode] : []);
    expect(r.logs[0].errorCode).toBe(runCode);
  });

  it("source_changed after a model call still reports the tokens that were spent", async () => {
    const r = await run({ createDraft: { ok: false, sqlState: "AI002" } });
    expect(r.logs[0]).toMatchObject({ inputTokens: 900, outputTokens: 700 });
  });
});

describe("unexpected failures", () => {
  it.each(["getSnapshot", "getEmployee", "startRun"] as const)("a throw in %s gives a safe 500 and leaks nothing", async (where) => {
    const r = await run({ throwIn: where });
    expect(r.response.status).toBe(500);
    expect(r.body).toEqual({ error: "internal_error", requestId: "req-1" });
    const text = JSON.stringify([r.body, r.logs]);
    for (const leak of ["SELECT", "secret_table", "SECRET-FEEDBACK-MARKER", "boom"]) expect(text).not.toContain(leak);
    expect(r.logs[0].errorCode).toBe("Error");
  });

  it("a throw while saving fails the run, so it is not left running", async () => {
    const r = await run({ createDraft: "throws" });
    expect(r.response.status).toBe(500);
    expect(r.failedRuns.map((f) => f.details.errorCode)).toEqual(["internal_error"]);
    expect(JSON.stringify([r.body, r.logs])).not.toContain("db.internal");
  });

  it("still answers when marking the run failed also throws", async () => {
    const r = await run({ createDraft: "throws", failRunThrows: true });
    expect(r.response.status).toBe(500);
    expect(r.body.error).toBe("internal_error");
  });

  it("a throw before any run exists does not try to fail one", async () => {
    const r = await run({ throwIn: "getSnapshot" });
    expect(r.failedRuns).toEqual([]);
  });
});

describe("logging", () => {
  const ALLOWED: Array<keyof LogEvent> = [
    "event",
    "requestId",
    "outcome",
    "httpStatus",
    "latencyMs",
    "errorCode",
    "cached",
    "generationId",
    "providerRequests",
    "repaired",
    "inputTokens",
    "outputTokens",
    "reasoningTokens",
  ];

  it("writes exactly one event per request, for every kind of outcome", async () => {
    const scenarios: Array<Partial<World>> = [
      {},
      { authenticated: null },
      { caller: null },
      { reusable: { id: IDS.cached } },
      { openai: [okStep(refusalBody())] },
      { createDraft: { ok: false, sqlState: "AI002" } },
      { throwIn: "getSnapshot" },
      { startRun: { cooldown: 30 } },
    ];
    for (const world of scenarios) {
      const r = await run(world);
      expect(r.logs, JSON.stringify(Object.keys(world))).toHaveLength(1);
      expect(r.logs[0].requestId).toBe(r.body.requestId);
      expect(r.logs[0].httpStatus).toBe(r.response.status);
    }
  });

  it("contains only approved metadata fields", async () => {
    const r = await run();
    for (const key of Object.keys(r.logs[0])) expect(ALLOWED, key).toContain(key as keyof LogEvent);
    expect(r.logs[0]).toMatchObject({
      event: "generate_insight",
      outcome: "created",
      httpStatus: 201,
      cached: false,
      generationId: IDS.run,
      providerRequests: 1,
      repaired: false,
      inputTokens: 900,
      outputTokens: 700,
      reasoningTokens: 120,
    });
    expect(typeof r.logs[0].latencyMs).toBe("number");
  });

  it("logs token usage for a failed run too (it was billed)", async () => {
    const r = await run({ openai: [okStep(refusalBody())] });
    expect(r.logs[0]).toMatchObject({ outcome: "invalid_model_output", errorCode: "model_refusal", outputTokens: 11 });
  });

  it("never logs review text, generated content, ids of people, the token or any key", async () => {
    const hostile = rawSnapshot();
    (hostile.reviews[0] as { feedback: string }).feedback = `SECRET-FEEDBACK-MARKER ${INJECTION_FEEDBACK.scores}`;
    const scenarios: Array<Partial<World>> = [
      { snapshot: hostile, openai: [okStep(completedBody("SECRET-OUTPUT-MARKER"))] },
      { snapshot: hostile, openai: [okStep(contentBody(validContent()))] },
      { snapshot: hostile, openai: [{ status: 500, json: { error: { message: "UPSTREAM-LEAK" } } }] },
      { snapshot: hostile, createDraft: "throws" },
    ];
    for (const world of scenarios) {
      const r = await run(world);
      const everything = JSON.stringify([r.logs, r.body]);
      for (const secret of [
        "SECRET-FEEDBACK-MARKER",
        "SECRET-OUTPUT-MARKER",
        "UPSTREAM-LEAK",
        FAKE_API_KEY,
        SERVICE_KEY,
        TOKEN,
        IDS.employee,
        IDS.manager,
        IDS.userId,
        ...REVIEWS.map((review) => review.feedback.slice(0, 25)),
        validContent().summary.slice(0, 25),
      ]) {
        expect(everything, secret).not.toContain(secret);
      }
    }
  });
});

describe("responses never carry secrets or internals", () => {
  it("across every outcome the body holds only a code, the request id and a small safe field", async () => {
    const scenarios: Array<Partial<World>> = [
      {},
      { authenticated: null },
      { caller: null },
      { provider: { ok: false, problem: "missing_api_key" } },
      { snapshot: { hash: null, reviews: [] } },
      { startRun: "in_progress" },
      { startRun: { cooldown: 30 } },
      { startRun: "daily_cap" },
      { openai: [okStep(refusalBody())] },
      { openai: [{ status: 500, json: {} }] },
      { createDraft: { ok: false, sqlState: "AI002" } },
      { throwIn: "getSnapshot" },
    ];
    const allowedKeys = new Set(["error", "requestId", "insightId", "cached", "reason", "retryAfterSeconds"]);
    for (const world of scenarios) {
      const r = await run(world);
      for (const key of Object.keys(r.body)) expect(allowedKeys.has(key), key).toBe(true);
      const text = JSON.stringify(r.body);
      for (const secret of [FAKE_API_KEY, SERVICE_KEY, TOKEN, "stack", " at ", "SELECT"]) expect(text).not.toContain(secret);
    }
  });

  it("a successful response does not contain the generated content", async () => {
    const r = await run();
    expect(JSON.stringify(r.body)).not.toContain(validContent().summary.slice(0, 20));
  });
});

describe("the contract with the caller (_shared/generate-contract.ts)", () => {
  it("every reply the handler produces is one the caller's reader understands, with the same meaning", async () => {
    const scenarios: Array<[Partial<World>, string]> = [
      [{}, "created"],
      [{ reusable: { id: IDS.cached } }, "cached"],
      [{ authenticated: null }, "unauthenticated"],
      [{ caller: null }, "forbidden"],
      [{ employees: { [IDS.employee]: null } }, "not_found"],
      [{ startRun: "in_progress" }, "generation_in_progress"],
      [{ createDraft: { ok: false, sqlState: "AI002" } }, "source_changed"],
      [{ snapshot: { hash: null, reviews: [] } }, "insufficient_history"],
      [{ startRun: { cooldown: 30 } }, "rate_limited"],
      [{ openai: [okStep(refusalBody())] }, "invalid_model_output"],
      [{ openai: [{ status: 500, json: {} }] }, "upstream_unavailable"],
      [{ provider: { ok: false, problem: "missing_api_key" } }, "not_configured"],
      [{ throwIn: "getSnapshot" }, "internal_error"],
    ];
    for (const [world, expected] of scenarios) {
      const r = await run(world);
      const reply = parseGenerateReply(r.response.status, r.body);
      if (expected === "created" || expected === "cached") expect(reply.kind, expected).toBe(expected);
      else expect(reply, expected).toMatchObject({ kind: "error", code: expected });
    }
    const bodyOnly = await run({}, post({}));
    expect(parseGenerateReply(bodyOnly.response.status, bodyOnly.body)).toMatchObject({ kind: "error", code: "invalid_request" });
  });

  it("the handler can answer with every code in the contract", () => {
    // STATUS in handler.ts is typed Record<ApiErrorCode, number>, so a missing
    // code is a compile error. This pins the list so a removal is a visible change.
    expect([...API_ERROR_CODES].sort()).toEqual([
      "forbidden",
      "generation_in_progress",
      "insufficient_history",
      "internal_error",
      "invalid_model_output",
      "invalid_request",
      "not_configured",
      "not_found",
      "rate_limited",
      "source_changed",
      "unauthenticated",
      "upstream_unavailable",
    ]);
  });
});

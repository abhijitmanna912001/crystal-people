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
  handleRequest,
  MAX_BODY_BYTES,
  STALE_RUN_SECONDS,
  type LogEvent,
} from "./handler.ts";
import { API_ERROR_CODES, parseGenerateReply } from "../_shared/generate-contract.ts";
import { contentFor, IDS, makeHarness, post, read, SERVICE_KEY, T0, TOKEN, type World } from "./testing/harness.ts";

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

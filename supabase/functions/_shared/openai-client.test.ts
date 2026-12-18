// @vitest-environment node
import { describe, expect, it } from "vitest";

import { backoffMs, callResponsesApi, hasTimeForAttempt, MIN_ATTEMPT_MS, remainingMs, type FetchLike } from "./openai-client.ts";
import { buildResponsesRequest } from "./openai-request.ts";
import { buildInsightPrompt } from "./prompt.ts";
import { FAKE_API_KEY, snapshot } from "./testing/fixtures.ts";
import { failedBody, fakeFetch, okStep, testClient, type Step } from "./testing/mock-openai.ts";

const prompt = buildInsightPrompt(snapshot());
const built = buildResponsesRequest({ model: "test-model-not-real", instructions: prompt.instructions, input: prompt.input });
if (!built.ok) throw new Error("fixture request must build");
const request = built.value;

const GOOD = okStep({ id: "resp_ok", status: "completed", output: [] });

function run(steps: Step[], overrides: Parameters<typeof testClient>[1] = {}) {
  const fake = fakeFetch(steps);
  const client = testClient(fake.fetchFn, overrides);
  return { fake, client, result: callResponsesApi(client.options, request) };
}

describe("backoffMs", () => {
  it("grows exponentially with equal jitter, up to the cap", () => {
    // random() = 0 gives the floor (half), random() close to 1 gives the ceiling.
    expect(backoffMs(0, null, () => 0)).toBe(250);
    expect(backoffMs(0, null, () => 0.999999)).toBe(500);
    expect(backoffMs(1, null, () => 0)).toBe(500);
    expect(backoffMs(2, null, () => 0)).toBe(1000);
    expect(backoffMs(10, null, () => 0.999999)).toBe(8000);
  });

  it("honours a numeric Retry-After, capped at 10 seconds", () => {
    expect(backoffMs(0, "3", () => 0)).toBe(3000);
    expect(backoffMs(0, "9999", () => 0)).toBe(10_000);
  });

  it("ignores a Retry-After that is not a plain number of seconds", () => {
    expect(backoffMs(0, "Wed, 21 Oct 2026 07:28:00 GMT", () => 0)).toBe(250);
    expect(backoffMs(0, "-5", () => 0)).toBe(250);
    expect(backoffMs(0, "", () => 0)).toBe(250);
  });

  it("never waits less than the jittered backoff, even when Retry-After is small", () => {
    expect(backoffMs(3, "1", () => 0)).toBe(2000);
  });
});

describe("a successful call", () => {
  it("returns the parsed body after one request", async () => {
    const { fake, result } = run([GOOD]);
    const outcome = await result;
    expect(outcome).toEqual({ ok: true, json: { id: "resp_ok", status: "completed", output: [] }, attempts: 1 });
    expect(fake.calls).toHaveLength(1);
  });

  it("posts the request body as JSON to /v1/responses on the given base URL", async () => {
    const { fake, result } = run([GOOD], { baseUrl: "http://127.0.0.1:54399" });
    await result;
    expect(fake.calls[0].url).toBe("http://127.0.0.1:54399/v1/responses");
    expect(fake.calls[0].body).toEqual(JSON.parse(JSON.stringify(request)));
    expect(fake.calls[0].headers["Content-Type"]).toBe("application/json");
  });

  it("sends the key only as a bearer token in the Authorization header", async () => {
    const { fake, result } = run([GOOD]);
    await result;
    expect(fake.calls[0].headers.Authorization).toBe(`Bearer ${FAKE_API_KEY}`);
    // And nowhere else: not in the URL, not in the body.
    expect(fake.calls[0].url).not.toContain(FAKE_API_KEY);
    expect(JSON.stringify(fake.calls[0].body)).not.toContain(FAKE_API_KEY);
    expect(Object.entries(fake.calls[0].headers).filter(([, v]) => v.includes(FAKE_API_KEY))).toHaveLength(1);
  });
});

describe("retries", () => {
  it.each([429, 500, 502, 503, 504, 408])("retries HTTP %i and then succeeds", async (status) => {
    const { fake, client, result } = run([{ status, json: {} }, GOOD]);
    const outcome = await result;
    expect(outcome.ok).toBe(true);
    expect(outcome.attempts).toBe(2);
    expect(fake.calls).toHaveLength(2);
    expect(client.sleeps).toHaveLength(1);
  });

  it("waits with the documented backoff between retries (random fixed at 0.5)", async () => {
    const { client, result } = run([{ status: 500, json: {} }, { status: 500, json: {} }, GOOD]);
    await result;
    expect(client.sleeps).toEqual([375, 750]);
  });

  it("waits at least Retry-After on a 429", async () => {
    const { client, result } = run([{ status: 429, json: {}, headers: { "retry-after": "4" } }, GOOD]);
    await result;
    expect(client.sleeps).toEqual([4000]);
  });

  it("gives up after maxRetries retries and reports the last failure", async () => {
    const { fake, client, result } = run([{ status: 503, json: {} }]);
    const outcome = await result;
    expect(outcome.ok).toBe(false);
    expect(outcome.attempts).toBe(3);
    expect(fake.calls).toHaveLength(3);
    expect(client.sleeps).toHaveLength(2);
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "http_5xx", publicCode: "upstream_unavailable", httpStatus: 503 });
  });

  it("does not retry at all when maxRetries is 0", async () => {
    const { fake, result } = run([{ status: 500, json: {} }, GOOD], { maxRetries: 0 });
    expect((await result).ok).toBe(false);
    expect(fake.calls).toHaveLength(1);
  });

  it("retries a 200 reply whose status says the run failed with server_error", async () => {
    const { fake, result } = run([okStep(failedBody("server_error")), GOOD]);
    expect((await result).ok).toBe(true);
    expect(fake.calls).toHaveLength(2);
  });

  it("does not retry a 200 reply that failed for another reason (it is returned for interpretation)", async () => {
    const { fake, result } = run([okStep(failedBody("invalid_prompt")), GOOD]);
    const outcome = await result;
    expect(outcome.ok).toBe(true);
    expect(fake.calls).toHaveLength(1);
  });

  it("stops retrying when the deadline would be exceeded", async () => {
    // Each attempt may take 1000 ms. The first retry waits 375 ms (random 0.5), so
    // a retry needs 1375 ms. A deadline of 1300 ms can not afford it; 1400 can.
    const tight = run([{ status: 500, json: {} }, GOOD], { deadlineAt: 1300, timeoutMs: 1000 });
    expect((await tight.result).ok).toBe(false);
    expect(tight.fake.calls).toHaveLength(1);

    const roomy = run([{ status: 500, json: {} }, GOOD], { deadlineAt: 1400, timeoutMs: 1000 });
    expect((await roomy.result).ok).toBe(true);
    expect(roomy.fake.calls).toHaveLength(2);
  });

  it("counts time already spent against the deadline", async () => {
    // The first attempt "takes" 90 s; with a 100 s deadline a retry that needs
    // a wait plus a 45 s attempt can not start.
    const fake = fakeFetch([{ status: 500, json: {} }, GOOD]);
    const client = testClient(fake.fetchFn, { timeoutMs: 45_000, deadlineAt: 100_000 });
    const inner = client.options.fetchFn;
    client.options.fetchFn = (url, init) => {
      client.clock.t += 90_000;
      return inner(url, init);
    };
    const outcome = await callResponsesApi(client.options, request);
    expect(outcome.ok).toBe(false);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("failures that are never retried", () => {
  it.each([
    [400, "http_400", "upstream_unavailable"],
    [401, "http_401", "not_configured"],
    [403, "http_403", "not_configured"],
    [404, "http_404", "upstream_unavailable"],
    [422, "http_422", "upstream_unavailable"],
    [409, "http_error", "upstream_unavailable"],
    [413, "http_error", "upstream_unavailable"],
  ])("HTTP %i is reported as %s and sent once", async (status, errorCode, publicCode) => {
    const { fake, client, result } = run([{ status, json: { error: { code: "x", message: "ignored" } } }, GOOD]);
    const outcome = await result;
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode, publicCode, retryable: false, httpStatus: status });
    expect(fake.calls).toHaveLength(1);
    expect(client.sleeps).toEqual([]);
  });

  it("treats a 429 for insufficient_quota as a billing problem, not a reason to retry", async () => {
    const { fake, result } = run([{ status: 429, json: { error: { code: "insufficient_quota", message: "x" } } }, GOOD]);
    const outcome = await result;
    expect(!outcome.ok && outcome.failure.errorCode).toBe("quota_exceeded");
    expect(fake.calls).toHaveLength(1);
  });

  it.each([
    ["an empty body", { status: 200, text: "" }],
    ["a body that is not JSON", { status: 200, text: "<html>gateway</html>" }],
    ["an enormous body", { status: 200, text: "x".repeat(1_000_001) }],
  ] as const)("%s is malformed_response and is not retried", async (_name, step) => {
    const { fake, result } = run([step, GOOD]);
    const outcome = await result;
    expect(!outcome.ok && outcome.failure.errorCode).toBe("malformed_response");
    expect(fake.calls).toHaveLength(1);
  });
});

describe("timeouts and network errors", () => {
  it("aborts a request that takes too long and reports request_timeout", async () => {
    const { fake, result } = run([{ hangs: true }], { timeoutMs: 15, maxRetries: 0 });
    const outcome = await result;
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "request_timeout", publicCode: "upstream_unavailable", retryable: true });
    expect(fake.calls).toHaveLength(1);
  });

  it("retries after a timeout", async () => {
    const { fake, result } = run([{ hangs: true }, GOOD], { timeoutMs: 15 });
    const outcome = await result;
    expect(outcome.ok).toBe(true);
    expect(fake.calls).toHaveLength(2);
  });

  it("retries a network error and then reports network_error", async () => {
    const { fake, result } = run([{ throws: new TypeError("fetch failed") }]);
    const outcome = await result;
    expect(!outcome.ok && outcome.failure.errorCode).toBe("network_error");
    expect(fake.calls).toHaveLength(3);
  });
});

describe("the API key and upstream text never escape", () => {
  const leaky = [
    ["a network error naming the key", { throws: new Error(`connect failed with Authorization: Bearer ${FAKE_API_KEY} to https://api.openai.com`) }],
    ["a 500 with a message", { status: 500, text: `{"error":{"message":"UPSTREAM-MESSAGE-LEAK ${FAKE_API_KEY}","code":"server_error"}}` }],
    ["a 401 that echoes the key", { status: 401, text: `{"error":{"message":"Incorrect API key provided: ${FAKE_API_KEY}","code":"invalid_api_key"}}` }],
    ["an HTML error page", { status: 502, text: `<html>UPSTREAM-MESSAGE-LEAK ${FAKE_API_KEY}</html>` }],
  ] as const;

  it.each(leaky)("%s leaves no trace in the result", async (_name, step) => {
    const { result } = run([step], { maxRetries: 0 });
    const text = JSON.stringify(await result);
    expect(text).not.toContain(FAKE_API_KEY);
    expect(text).not.toContain("UPSTREAM-MESSAGE-LEAK");
    expect(text).not.toContain("connect failed");
  });

  it("leaves no trace after a success either", async () => {
    const { result } = run([GOOD]);
    expect(JSON.stringify(await result)).not.toContain(FAKE_API_KEY);
  });
});

describe("an unusable key is refused before any request", () => {
  it.each([
    ["empty", ""],
    ["with a space", "sk test"],
    ["with a line break (header injection)", "key\r\nX-Evil: 1"],
    ["with a tab", "key\tvalue"],
    ["with a NUL", "key\u0000"],
  ])("%s", async (_name, apiKey) => {
    const { fake, result } = run([GOOD], { apiKey });
    const outcome = await result;
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "invalid_api_key", publicCode: "not_configured" });
    expect(outcome.attempts).toBe(0);
    expect(fake.calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// One absolute deadline, shared by every attempt, wait and retry
// ---------------------------------------------------------------------------

/** A fetch that spends `ms` of fake time, then answers with the next step. */
function slowFetch(clock: { t: number }, steps: Array<{ ms: number; step: Step }>, starts: number[] = []) {
  let index = 0;
  const calls: number[] = starts;
  const fetchFn: FetchLike = (_url, init) => {
    calls.push(clock.t);
    const entry = steps[Math.min(index++, steps.length - 1)];
    clock.t += entry.ms;
    const step = entry.step;
    if ("status" in step) {
      return Promise.resolve({
        status: step.status,
        headers: { get: () => null },
        text: () => Promise.resolve(step.text ?? JSON.stringify(step.json ?? {})),
      });
    }
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  return { fetchFn, starts: calls };
}

describe("the shared deadline (absolute, never reset)", () => {
  it("reports the time left against the fixed deadline, and whether an attempt still fits", () => {
    const { options, clock } = testClient(fakeFetch([GOOD]).fetchFn, { deadlineAt: 50_000, timeoutMs: 45_000 });
    expect(remainingMs(options)).toBe(50_000);
    expect(hasTimeForAttempt(options)).toBe(true);
    clock.t = 50_000 - MIN_ATTEMPT_MS;
    expect(hasTimeForAttempt(options)).toBe(true);
    clock.t += 1;
    expect(hasTimeForAttempt(options)).toBe(false);
    expect(remainingMs(options)).toBe(MIN_ATTEMPT_MS - 1);
  });

  it("an initial request that uses most of the budget leaves no room for a retry", async () => {
    // 80 s budget; the first attempt takes 71 s and fails with a 503. A retry
    // would need its wait plus at least MIN_ATTEMPT_MS: only about 9 s remain.
    const clock = { t: 0 };
    const slow = slowFetch(clock, [{ ms: 71_000, step: { status: 503, json: {} } }, { ms: 1, step: GOOD }]);
    const { options, sleeps } = testClient(slow.fetchFn, { deadlineAt: 80_000, timeoutMs: 45_000, maxRetries: 2, now: () => clock.t });
    const outcome = await callResponsesApi(options, request);
    expect(slow.starts).toEqual([0]);
    expect(sleeps).toEqual([]);
    expect(outcome.attempts).toBe(1);
    // The real reason is reported, not a made-up timeout.
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "http_5xx", publicCode: "upstream_unavailable" });
  });

  it("retries share one budget: they stop when it is spent, however many are allowed", async () => {
    const clock = { t: 0 };
    const slow = slowFetch(clock, [{ ms: 30_000, step: { status: 503, json: {} } }]);
    const { options } = testClient(slow.fetchFn, {
      deadlineAt: 80_000,
      timeoutMs: 45_000,
      maxRetries: 10,
      now: () => clock.t,
      sleep: (ms) => {
        clock.t += ms;
        return Promise.resolve();
      },
    });
    const outcome = await callResponsesApi(options, request);
    expect(outcome.ok).toBe(false);
    // 30 s + wait + 30 s + wait leaves about 18 s, so a third attempt is allowed to start
    // and would end past the deadline; a fourth never starts.
    expect(slow.starts.length).toBeLessThanOrEqual(3);
    for (const start of slow.starts) expect(80_000 - start).toBeGreaterThanOrEqual(MIN_ATTEMPT_MS);
    expect(clock.t).toBeLessThan(80_000 + 30_000);
  });

  it("never starts a request once the deadline has passed", async () => {
    const fake = fakeFetch([GOOD]);
    const { options, clock } = testClient(fake.fetchFn, { deadlineAt: 5000, timeoutMs: 1000 });
    clock.t = 5000;
    const outcome = await callResponsesApi(options, request);
    expect(fake.calls).toHaveLength(0);
    expect(outcome.attempts).toBe(0);
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "deadline_exceeded", publicCode: "upstream_unavailable", retryable: false, repairable: false });
  });

  it("does not start a request when less than the shortest useful attempt is left", async () => {
    const fake = fakeFetch([GOOD]);
    const { options, clock } = testClient(fake.fetchFn, { deadlineAt: 100_000, timeoutMs: 45_000 });
    clock.t = 100_000 - (MIN_ATTEMPT_MS - 1);
    const outcome = await callResponsesApi(options, request);
    expect(fake.calls).toHaveLength(0);
    expect(!outcome.ok && outcome.failure.errorCode).toBe("deadline_exceeded");
  });

  it("aborts an attempt at the deadline, not at its own longer timeout, and reports deadline_exceeded", async () => {
    // The attempt may take 5 s on its own, but only 40 ms of the shared budget remain.
    const signals: AbortSignal[] = [];
    const hang: FetchLike = (_url, init) => {
      signals.push(init.signal);
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    const { options } = testClient(hang, { deadlineAt: 40, timeoutMs: 5000, minAttemptMs: 5, maxRetries: 3 });
    const started = Date.now();
    const outcome = await callResponsesApi(options, request);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(outcome.attempts).toBe(1);
    expect(!outcome.ok && outcome.failure).toMatchObject({ errorCode: "deadline_exceeded", publicCode: "upstream_unavailable", retryable: false });
  });

  it("an attempt's own timeout, when the deadline is further away, is still request_timeout and is retried", async () => {
    const { fake, result } = run([{ hangs: true }, GOOD], { timeoutMs: 15, minAttemptMs: 5, deadlineAt: 10_000 });
    expect((await result).ok).toBe(true);
    expect(fake.calls).toHaveLength(2);
  });

  it("returns at the deadline even when fetch ignores its abort signal", async () => {
    const deaf: FetchLike = () => new Promise(() => undefined);
    const { options } = testClient(deaf, { deadlineAt: 30, timeoutMs: 5000, minAttemptMs: 5, maxRetries: 0 });
    const started = Date.now();
    const outcome = await callResponsesApi(options, request);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(!outcome.ok && outcome.failure.errorCode).toBe("deadline_exceeded");
  });

  it("a timeout failure carries no key, no URL and no upstream text", async () => {
    const hang: FetchLike = (_url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error(`aborted ${FAKE_API_KEY} https://api.openai.com`))));
    const { options } = testClient(hang, { deadlineAt: 30, timeoutMs: 5000, minAttemptMs: 5, maxRetries: 0 });
    const text = JSON.stringify(await callResponsesApi(options, request));
    expect(text).not.toContain(FAKE_API_KEY);
    expect(text).not.toContain("api.openai.com");
  });

  it("does not wait for a backoff the deadline can not afford", async () => {
    // 200 ms left after the failed attempt, a Retry-After of 9 s: the wait alone would pass the deadline.
    const fake = fakeFetch([{ status: 429, json: {}, headers: { "retry-after": "9" } }, GOOD]);
    const { options, sleeps } = testClient(fake.fetchFn, { deadlineAt: 1200, timeoutMs: 1000, minAttemptMs: 100 });
    const outcome = await callResponsesApi(options, request);
    expect(sleeps).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    expect(!outcome.ok && outcome.failure.errorCode).toBe("http_429");
  });
});

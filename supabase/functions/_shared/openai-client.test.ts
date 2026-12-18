// @vitest-environment node
import { describe, expect, it } from "vitest";

import { backoffMs, callResponsesApi } from "./openai-client.ts";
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
    const tight = run([{ status: 500, json: {} }, GOOD], { deadlineMs: 1300, timeoutMs: 1000 });
    expect((await tight.result).ok).toBe(false);
    expect(tight.fake.calls).toHaveLength(1);

    const roomy = run([{ status: 500, json: {} }, GOOD], { deadlineMs: 1400, timeoutMs: 1000 });
    expect((await roomy.result).ok).toBe(true);
    expect(roomy.fake.calls).toHaveLength(2);
  });

  it("counts time already spent against the deadline", async () => {
    // The first attempt "takes" 90 s; with a 100 s deadline a retry that needs
    // a wait plus a 45 s attempt can not start.
    const fake = fakeFetch([{ status: 500, json: {} }, GOOD]);
    const client = testClient(fake.fetchFn, { timeoutMs: 45_000, deadlineMs: 100_000 });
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

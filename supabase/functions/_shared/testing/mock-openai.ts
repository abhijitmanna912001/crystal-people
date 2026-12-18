// Mocked OpenAI Responses API, for tests. No network, no real key.
// The body shapes follow OpenAI's documented response object (see README.md).

import type { ClientOptions, FetchLike } from "../openai-client.ts";
import { FAKE_API_KEY } from "./fixtures.ts";

type Json = Record<string, unknown>;

export function usage(overrides: { input?: number; output?: number; reasoning?: number; cached?: number } = {}): Json {
  const input = overrides.input ?? 900;
  const output = overrides.output ?? 700;
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: overrides.cached ?? 0, cache_write_tokens: 0 },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: overrides.reasoning ?? 120 },
    total_tokens: input + output,
  };
}

const base = { id: "resp_test_1", object: "response", model: "test-model-not-real", error: null };

/** A completed reply: a reasoning item (ignored) and an assistant message holding the text. */
export function completedBody(text: string, extra: Json = {}): Json {
  return {
    ...base,
    status: "completed",
    incomplete_details: null,
    output: [
      { id: "rs_1", type: "reasoning", summary: [] },
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
      },
    ],
    usage: usage(),
    ...extra,
  };
}

export function contentBody(content: unknown, extra: Json = {}): Json {
  return completedBody(JSON.stringify(content), extra);
}

export function refusalBody(): Json {
  return {
    ...base,
    status: "completed",
    incomplete_details: null,
    output: [
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "refusal", refusal: "I'm sorry, I cannot assist with that request." }],
      },
    ],
    usage: usage({ output: 11, reasoning: 0 }),
  };
}

export function incompleteBody(reason: string): Json {
  return {
    ...base,
    status: "incomplete",
    incomplete_details: { reason },
    output: [
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "incomplete",
        content: [{ type: "output_text", text: '{"summary": "cut o', annotations: [], logprobs: [] }],
      },
    ],
    usage: usage({ output: 6000, reasoning: 5800 }),
  };
}

export function failedBody(code: string): Json {
  return { ...base, status: "failed", error: { code, message: "SECRET-UPSTREAM-MESSAGE" }, output: [], usage: null };
}

// ---------------------------------------------------------------------------
// A scripted fake fetch
// ---------------------------------------------------------------------------

export type Step =
  | { status: number; json?: unknown; text?: string; headers?: Record<string, string> }
  | { throws: Error }
  | { hangs: true };

export type RecordedCall = {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};

/** Plays the steps in order, one per call; the last step repeats. Records every call. */
export function fakeFetch(steps: Step[]): { fetchFn: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn: FetchLike = (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if ("throws" in step) return Promise.reject(step.throws);
    if ("hangs" in step) {
      return new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    const headers = step.headers ?? {};
    return Promise.resolve({
      status: step.status,
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      text: () => Promise.resolve(step.text ?? JSON.stringify(step.json ?? {})),
    });
  };
  return { fetchFn, calls };
}

export function okStep(json: unknown): Step {
  return { status: 200, json };
}

/** Client options with a fake clock: sleeping advances time instantly and is recorded. */
export function testClient(
  fetchFn: FetchLike,
  overrides: Partial<ClientOptions> = {},
): { options: ClientOptions; sleeps: number[]; clock: { t: number } } {
  const clock = { t: 0 };
  const sleeps: number[] = [];
  const options: ClientOptions = {
    apiKey: FAKE_API_KEY,
    baseUrl: "https://api.openai.com",
    fetchFn,
    timeoutMs: 1000,
    maxRetries: 2,
    // Absolute, on the fake clock that starts at 0.
    deadlineAt: 100_000,
    sleep: (ms) => {
      sleeps.push(ms);
      clock.t += ms;
      return Promise.resolve();
    },
    random: () => 0.5,
    now: () => clock.t,
    ...overrides,
  };
  return { options, sleeps, clock };
}

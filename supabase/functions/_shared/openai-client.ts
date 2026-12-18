// Sends one Responses API request, with a timeout and bounded retries.
//
// PURE: it reads no environment variable. The caller (the Edge Function) passes
// the API key, the base URL (already vetted by resolveOpenAiBaseUrl), fetch,
// a sleep function and a clock. That is what lets the tests run it with a fake
// fetch and no key, and what keeps the key out of this file.
//
// The key is used in exactly one place, the Authorization header, and appears
// in no returned value, no thrown error and no log line (there is no logging
// here). Upstream error BODIES are read only for OpenAI's short `error.code`;
// the message text is discarded.
//
// Retries (transport level only): timeouts, network errors, HTTP 408, 429 (not
// "insufficient_quota") and 5xx are retried with exponential backoff and jitter,
// honouring Retry-After, up to `maxRetries` retries. 400/401/403/404/422 and the
// rest are never retried.
//
// ONE ABSOLUTE DEADLINE. `deadlineAt` is a point in time (in the units of `now()`),
// fixed by the caller before the first request. Every attempt, every backoff
// wait and the caller's repair request share it, and nothing here ever moves it.
//   * Before each attempt the time left is read. If it is less than the shortest
//     attempt worth starting (`minAttemptMs`), no request is sent.
//   * A retry is only chosen if, after its backoff wait, an attempt still fits.
//   * Each attempt is aborted at the earlier of its own timeout and the deadline.
//     The wait for the reply is also raced against that abort, so a `fetch` that
//     ignores its signal still can not hold the call past the deadline.
//   * An attempt cut short by the deadline is `deadline_exceeded` (never retried);
//     one cut short by its own timeout is `request_timeout` (retried if time allows).

import { failure, failureForHttpStatus, type GenerationFailure } from "./errors.ts";
import { RESPONSES_PATH, type ResponsesRequestBody } from "./openai-request.ts";
import { hasStrippableCharacters } from "./text.ts";

/** The part of `fetch` this module uses, so tests can supply a fake. */
export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type ClientOptions = {
  /** Passed in by the caller. Never read from the environment here. */
  apiKey: string;
  /** From resolveOpenAiBaseUrl. */
  baseUrl: string;
  fetchFn: FetchLike;
  /** Per attempt. An attempt is also cut short by the deadline, whichever comes first. */
  timeoutMs: number;
  maxRetries: number;
  /**
   * The absolute moment, in the units of `now()`, by which all provider work must
   * be over. Set ONCE, before the first request, and shared by every attempt,
   * retry wait and repair request. It is never reset or extended.
   */
  deadlineAt: number;
  /**
   * The shortest attempt worth starting. With less time left, no request is sent.
   * Default: the smaller of `timeoutMs` and MIN_ATTEMPT_MS.
   */
  minAttemptMs?: number;
  sleep: (ms: number) => Promise<void>;
  /** 0 <= x < 1. */
  random: () => number;
  now: () => number;
};

export type CallResult =
  | { ok: true; json: unknown; attempts: number }
  | { ok: false; failure: GenerationFailure; attempts: number };

/** A model call needs at least this long to be worth starting. A shorter slice of budget is not used. */
export const MIN_ATTEMPT_MS = 10_000;
const MAX_BODY_CHARS = 1_000_000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;
const MAX_RETRY_AFTER_MS = 10_000;

/**
 * How long to wait before retry number `retryIndex` (0 for the first retry).
 * Exponential from 500 ms, capped at 8 s, with "equal jitter" (half fixed, half
 * random). A numeric Retry-After header (seconds) raises the wait to at least
 * that, capped at 10 s.
 */
export function backoffMs(retryIndex: number, retryAfterHeader: string | null, random: () => number): number {
  const ceiling = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** retryIndex);
  const jittered = ceiling / 2 + (ceiling / 2) * random();
  const seconds = retryAfterHeader !== null && /^\d{1,4}$/.test(retryAfterHeader.trim()) ? Number(retryAfterHeader) : null;
  const requested = seconds === null ? 0 : Math.min(MAX_RETRY_AFTER_MS, seconds * 1000);
  return Math.round(Math.max(jittered, requested));
}

/** OpenAI's short error code from an error body, or null. The message text is never read. */
function errorCodeOf(text: string): string | null {
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "object" && body !== null && "error" in body) {
      const error = (body as { error: unknown }).error;
      if (typeof error === "object" && error !== null && "code" in error) {
        const code = (error as { code: unknown }).code;
        if (typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code)) return code;
      }
    }
  } catch {
    // Not JSON. There is no code.
  }
  return null;
}

/** A 200 reply whose status says the run failed on OpenAI's side in a way worth retrying. */
function isRetryableFailedBody(json: unknown): boolean {
  if (typeof json !== "object" || json === null) return false;
  const { status, error } = json as { status?: unknown; error?: unknown };
  if (status !== "failed" || typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return code === "server_error" || code === "rate_limit_exceeded";
}

/** Time left before the shared deadline. Zero or negative once it has passed. */
export function remainingMs(options: Pick<ClientOptions, "deadlineAt" | "now">): number {
  return options.deadlineAt - options.now();
}

function shortestAttemptMs(options: Pick<ClientOptions, "timeoutMs" | "minAttemptMs">): number {
  return options.minAttemptMs ?? Math.min(options.timeoutMs, MIN_ATTEMPT_MS);
}

/** True if a request started `afterMs` from now would still have a worthwhile slice of the budget. */
export function hasTimeForAttempt(options: ClientOptions, afterMs = 0): boolean {
  return remainingMs(options) - afterMs >= shortestAttemptMs(options);
}

type Attempt =
  | { kind: "ok"; json: unknown }
  | { kind: "failed"; failure: GenerationFailure; retryAfter: string | null };

async function attemptOnce(options: ClientOptions, body: string, budgetMs: number): Promise<Attempt> {
  // The attempt ends at its own timeout or at the deadline, whichever is first.
  const limitedByDeadline = budgetMs <= options.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, Math.min(options.timeoutMs, budgetMs)));
  // Settles (by rejecting) the moment the attempt is aborted, even if `fetch`
  // does not react to its signal. Raced against the exchange below.
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  try {
    const exchange = (async () => {
      const response = await options.fetchFn(`${options.baseUrl}${RESPONSES_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      const retryAfter = response.headers.get("retry-after");
      return { response, retryAfter, text: await response.text() };
    })();
    const { response, retryAfter, text } = await Promise.race([exchange, aborted]);

    if (response.status < 200 || response.status > 299) {
      return {
        kind: "failed",
        failure: failureForHttpStatus(response.status, errorCodeOf(text.slice(0, 10_000))),
        retryAfter,
      };
    }
    if (text.length === 0 || text.length > MAX_BODY_CHARS) {
      return { kind: "failed", failure: failure("malformed_response", { httpStatus: response.status }), retryAfter: null };
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { kind: "failed", failure: failure("malformed_response", { httpStatus: response.status }), retryAfter: null };
    }
    if (isRetryableFailedBody(json)) {
      return { kind: "failed", failure: { ...failure("http_5xx", { httpStatus: response.status }) }, retryAfter };
    }
    return { kind: "ok", json };
  } catch {
    // An abort is our timeout or the deadline. Anything else is a network-level
    // failure. The thrown error is dropped on purpose: it may name the URL or
    // carry headers.
    const code = controller.signal.aborted ? (limitedByDeadline ? "deadline_exceeded" : "request_timeout") : "network_error";
    return { kind: "failed", failure: failure(code), retryAfter: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function callResponsesApi(options: ClientOptions, request: ResponsesRequestBody): Promise<CallResult> {
  // A key with whitespace or a control character could inject headers.
  if (options.apiKey.length === 0 || /\s/.test(options.apiKey) || hasStrippableCharacters(options.apiKey)) {
    return { ok: false, failure: failure("invalid_api_key"), attempts: 0 };
  }

  const body = JSON.stringify(request);
  let attempts = 0;
  let last: GenerationFailure | null = null;

  for (;;) {
    // Never start work that does not fit in what is left of the shared deadline.
    // On a first attempt that is a timeout; on a retry the earlier failure is
    // the better explanation, so it is the one reported.
    const remaining = remainingMs(options);
    if (remaining < shortestAttemptMs(options)) {
      return { ok: false, failure: last ?? failure("deadline_exceeded"), attempts };
    }

    attempts += 1;
    const result = await attemptOnce(options, body, remaining);
    if (result.kind === "ok") return { ok: true, json: result.json, attempts };
    last = result.failure;

    const retriesUsed = attempts - 1;
    if (!result.failure.retryable || retriesUsed >= options.maxRetries) {
      return { ok: false, failure: result.failure, attempts };
    }
    const wait = backoffMs(retriesUsed, result.retryAfter, options.random);
    // Only wait if an attempt still fits afterwards.
    if (!hasTimeForAttempt(options, wait)) {
      return { ok: false, failure: result.failure, attempts };
    }
    await options.sleep(wait);
  }
}

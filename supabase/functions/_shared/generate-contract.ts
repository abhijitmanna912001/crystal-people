// The contract between the generate-insight Edge Function and its caller (the
// Next.js Server Action): the error codes the function can answer with, and a
// strict reader for its replies.
//
// Both sides import this file, so they can not drift apart: the handler's table
// of HTTP statuses is typed with ApiErrorCode, and the caller reads replies with
// parseGenerateReply. A reply that does not match is NOT trusted: it becomes a
// "bad_reply" and the user sees a generic message. Nothing from the body other
// than the fields read here is ever used (no message, no stack, no detail).

/** Every error code the function answers with. */
export const API_ERROR_CODES = [
  "invalid_request",
  "unauthenticated",
  "forbidden",
  "not_found",
  "generation_in_progress",
  "source_changed",
  "insufficient_history",
  "rate_limited",
  "invalid_model_output",
  "upstream_unavailable",
  "not_configured",
  "internal_error",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export type RateLimitReason = "cooldown" | "daily_cap";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a caller learns from a reply. */
export type GenerateReply =
  | { kind: "created"; insightId: string }
  | { kind: "cached"; insightId: string }
  | { kind: "error"; code: ApiErrorCode; reason: RateLimitReason | null; retryAfterSeconds: number | null }
  /** Not a reply this contract allows. Never shown to a user as it is. */
  | { kind: "bad_reply" };

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Reads a reply from its HTTP status and parsed JSON body.
 *   201 {insightId, cached:false}    created
 *   200 {insightId, cached:true}     cached
 *   4xx/5xx {error, reason?, retryAfterSeconds?}   error
 * The status and the body must agree; anything else is a bad reply.
 */
export function parseGenerateReply(status: number, body: unknown): GenerateReply {
  if (!isRecordLike(body)) return { kind: "bad_reply" };

  if (status === 201 || status === 200) {
    const { insightId, cached } = body;
    if (typeof insightId !== "string" || !UUID.test(insightId)) return { kind: "bad_reply" };
    if (status === 201 && cached === false) return { kind: "created", insightId: insightId.toLowerCase() };
    if (status === 200 && cached === true) return { kind: "cached", insightId: insightId.toLowerCase() };
    return { kind: "bad_reply" };
  }

  if (status >= 400 && status <= 599 && isApiErrorCode(body.error)) {
    const reason = body.reason === "cooldown" || body.reason === "daily_cap" ? body.reason : null;
    const seconds = body.retryAfterSeconds;
    const retryAfterSeconds =
      typeof seconds === "number" && Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600 ? seconds : null;
    return { kind: "error", code: body.error, reason: body.error === "rate_limited" ? reason : null, retryAfterSeconds };
  }

  return { kind: "bad_reply" };
}

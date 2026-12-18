// What the "generate insight" Server Action accepts and returns, and the words
// shown for each outcome. A plain module (no "use server"), because a
// "use server" file may only export async functions and both the action and the
// button need these. Same split as features/reviews/review-save.ts.
//
// Every message is fixed text written here. Nothing from the Edge Function, from
// OpenAI or from the database is ever shown to the user as it arrived, so a
// provider message, a stack trace or review text can not reach the screen.

import type { ApiErrorCode, RateLimitReason } from "@insight-shared/generate-contract.ts";

/**
 * What the browser sends. Note what is NOT here: no role, no user id, no token,
 * no flag. Who is asking, and whether they may, is read from the session on the
 * server. `employeeId` is untrusted and checked again there.
 */
export type GenerateInsightInput = { employeeId: string };

/** Why a generation did not happen. Mostly the Edge Function's own codes. */
export type GenerateInsightErrorKind =
  | ApiErrorCode
  /** The Edge Function could not be reached, or answered with something that is not its contract. */
  | "unavailable";

export type GenerateInsightResult =
  | { ok: true; kind: "created" | "cached"; message: string }
  | { ok: false; error: GenerateInsightErrorKind; message: string; retryAfterSeconds?: number };

export const GENERATE_MESSAGES = {
  created: "Draft created. It is an AI-generated draft, it is not approved, and the employee can not see it.",
  cached: "No new insight was generated: the reviews have not changed since the insight below was made.",
  unauthenticated: "Your session has ended. Sign in again to generate an insight.",
  forbidden: "Only a manager can generate insights.",
  invalid_request: "This request could not be read. Reload the page and try again.",
  not_found: "This employee could not be found. Go back and try again.",
  insufficient_history: "At least two saved reviews are needed before an insight can be generated.",
  generation_in_progress:
    "An insight is already being generated for this employee. Wait a moment, then reload the page to see it.",
  source_changed: "A review changed while the insight was being generated, so nothing was saved. Try again.",
  rate_limited_cooldown: "An insight was generated for this employee a moment ago.",
  rate_limited_daily_cap: "You have reached today's limit for generating insights. Try again tomorrow.",
  rate_limited: "Too many insights have been requested. Try again later.",
  invalid_model_output: "The AI could not produce a usable insight this time. Try again in a moment.",
  upstream_unavailable: "The AI service is not available right now. Try again in a moment.",
  not_configured: "AI insights are not set up yet. Ask your administrator.",
  internal_error: "The insight could not be generated right now. Try again in a moment.",
  unavailable: "The insight could not be generated right now. Try again in a moment.",
} as const;

/** The message for a failure, with the wait added for a cooldown. */
export function failureMessage(
  error: GenerateInsightErrorKind,
  reason: RateLimitReason | null = null,
  retryAfterSeconds: number | null = null,
): string {
  if (error === "rate_limited") {
    if (reason === "daily_cap") return GENERATE_MESSAGES.rate_limited_daily_cap;
    if (reason === "cooldown") {
      return retryAfterSeconds === null
        ? `${GENERATE_MESSAGES.rate_limited_cooldown} Try again in a minute.`
        : `${GENERATE_MESSAGES.rate_limited_cooldown} Try again in ${retryAfterSeconds} ${retryAfterSeconds === 1 ? "second" : "seconds"}.`;
    }
    return GENERATE_MESSAGES.rate_limited;
  }
  return GENERATE_MESSAGES[error];
}

export function generateFailure(
  error: GenerateInsightErrorKind,
  reason: RateLimitReason | null = null,
  retryAfterSeconds: number | null = null,
): Extract<GenerateInsightResult, { ok: false }> {
  return {
    ok: false,
    error,
    message: failureMessage(error, reason, retryAfterSeconds),
    ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
  };
}

/** Generation needs at least this many saved reviews. The Edge Function enforces it too. */
export const MIN_REVIEWS_FOR_INSIGHT = 2;

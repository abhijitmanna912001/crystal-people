// Why a generation can fail, in two vocabularies:
//   * errorCode: a precise, stable machine code. It is what gets stored in
//     ai_insight_generations.error_code (snake_case, at most 64 characters).
//   * publicCode: the coarse code the Edge Function returns to the caller. It
//     never carries upstream text.
// Neither ever contains review text, model output, an upstream error message,
// an API key or a header.

import type { Issue } from "./issues.ts";

export type PublicErrorCode = "invalid_model_output" | "upstream_unavailable" | "not_configured";

/** HTTP status the Edge Function answers with for each public code. */
export const PUBLIC_ERROR_STATUS: Record<PublicErrorCode, number> = {
  invalid_model_output: 502,
  upstream_unavailable: 503,
  not_configured: 500,
};

type Behaviour = {
  publicCode: PublicErrorCode;
  /** The same request may succeed if sent again (transport level). */
  retryable: boolean;
  /** One regeneration attempt, told which rules were broken, may succeed. */
  repairable: boolean;
};

const BEHAVIOUR = {
  // The model answered, but not usably.
  model_refusal: { publicCode: "invalid_model_output", retryable: false, repairable: false },
  response_incomplete: { publicCode: "invalid_model_output", retryable: false, repairable: false },
  content_filtered: { publicCode: "invalid_model_output", retryable: false, repairable: false },
  malformed_response: { publicCode: "invalid_model_output", retryable: false, repairable: false },
  invalid_json: { publicCode: "invalid_model_output", retryable: false, repairable: true },
  invalid_content: { publicCode: "invalid_model_output", retryable: false, repairable: true },
  evidence_invalid: { publicCode: "invalid_model_output", retryable: false, repairable: true },
  // OpenAI reported a failure, or could not be reached.
  response_failed: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  http_408: { publicCode: "upstream_unavailable", retryable: true, repairable: false },
  http_429: { publicCode: "upstream_unavailable", retryable: true, repairable: false },
  quota_exceeded: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  http_5xx: { publicCode: "upstream_unavailable", retryable: true, repairable: false },
  request_timeout: { publicCode: "upstream_unavailable", retryable: true, repairable: false },
  network_error: { publicCode: "upstream_unavailable", retryable: true, repairable: false },
  // The generation's shared time budget ran out (during a request, or before one
  // could usefully start). Never retried or repaired: there is no time left.
  deadline_exceeded: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  // Our request was refused. Retrying the same request can not help.
  http_400: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  http_404: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  http_422: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  http_error: { publicCode: "upstream_unavailable", retryable: false, repairable: false },
  // Configuration: the key, the model name or the base URL is wrong.
  http_401: { publicCode: "not_configured", retryable: false, repairable: false },
  http_403: { publicCode: "not_configured", retryable: false, repairable: false },
  invalid_api_key: { publicCode: "not_configured", retryable: false, repairable: false },
  invalid_model_config: { publicCode: "not_configured", retryable: false, repairable: false },
  invalid_base_url: { publicCode: "not_configured", retryable: false, repairable: false },
} as const satisfies Record<string, Behaviour>;

export type FailureCode = keyof typeof BEHAVIOUR;

export type GenerationFailure = {
  errorCode: FailureCode;
  publicCode: PublicErrorCode;
  retryable: boolean;
  repairable: boolean;
  /** Rule findings (codes and paths only) for invalid output. Empty otherwise. */
  issues: Issue[];
  /** The HTTP status OpenAI answered with, when there was one. */
  httpStatus: number | null;
};

export function failure(
  errorCode: FailureCode,
  details: { issues?: Issue[]; httpStatus?: number | null } = {},
): GenerationFailure {
  const behaviour: Behaviour = BEHAVIOUR[errorCode];
  return {
    errorCode,
    publicCode: behaviour.publicCode,
    retryable: behaviour.retryable,
    repairable: behaviour.repairable,
    issues: details.issues ?? [],
    httpStatus: details.httpStatus ?? null,
  };
}

/** Maps an HTTP status OpenAI answered with to a failure. `errorCodeFromBody` is OpenAI's own error.code, if any. */
export function failureForHttpStatus(status: number, errorCodeFromBody: string | null): GenerationFailure {
  const details = { httpStatus: status };
  if (status === 429 && errorCodeFromBody === "insufficient_quota") return failure("quota_exceeded", details);
  if (status === 429) return failure("http_429", details);
  if (status === 408) return failure("http_408", details);
  if (status >= 500 && status <= 599) return failure("http_5xx", details);
  if (status === 400) return failure("http_400", details);
  if (status === 401) return failure("http_401", details);
  if (status === 403) return failure("http_403", details);
  if (status === 404) return failure("http_404", details);
  if (status === 422) return failure("http_422", details);
  return failure("http_error", details);
}

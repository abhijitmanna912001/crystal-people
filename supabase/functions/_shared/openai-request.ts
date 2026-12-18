// The request sent to the OpenAI Responses API (POST /v1/responses).
//
// Every parameter below was checked against OpenAI's official documentation
// (see README.md in this folder for the pages and the decisions). In short:
//   * Structured Outputs: text.format = { type: "json_schema", name, schema, strict: true }
//   * store: false. The API default is TRUE (responses stored for at least 30
//     days), so it must be set explicitly.
//   * max_output_tokens (minimum 16) INCLUDES reasoning tokens, so the budget
//     must leave room to think as well as to write.
//   * reasoning.effort: "low" | "medium" | "high". "none" is not offered because
//     the API rejects it for some models.
//   * safety_identifier: a stable, hashed id (at most 128 characters); never a
//     name or email.
//   * No tools, so nothing can be called. No temperature: reasoning models
//     control their own sampling.
// The model name is NOT chosen here: it comes from the OPENAI_MODEL function
// secret and is passed in.

import { buildInsightJsonSchema, INSIGHT_FORMAT_NAME } from "./insight-schema.ts";
import type { PromptMessage } from "./prompt.ts";
import { err, ok, type Result } from "./result.ts";

export const OPENAI_ORIGIN = "https://api.openai.com";
export const RESPONSES_PATH = "/v1/responses";

export type ReasoningEffort = "low" | "medium" | "high";
const EFFORTS: readonly string[] = ["low", "medium", "high"];

/** The smallest max_output_tokens the API accepts. */
export const MIN_OUTPUT_TOKENS = 16;
/**
 * Default budget. It covers the reasoning tokens as well as roughly 1 500 tokens
 * of insight. Raising it costs nothing unless the model uses it.
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 6000;
export const MAX_OUTPUT_TOKENS_CEILING = 32000;

export type ResponsesRequestBody = {
  model: string;
  instructions: string;
  input: PromptMessage[];
  max_output_tokens: number;
  store: false;
  reasoning: { effort: ReasoningEffort };
  text: {
    format: {
      type: "json_schema";
      name: string;
      strict: true;
      schema: Record<string, unknown>;
    };
  };
  safety_identifier?: string;
};

export type RequestProblem = "invalid_model" | "invalid_max_output_tokens" | "invalid_effort" | "invalid_safety_identifier";

export type RequestParams = {
  model: string;
  instructions: string;
  input: PromptMessage[];
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** Hashed, never a name or email. */
  safetyIdentifier?: string;
};

/** A model id as OpenAI publishes them: letters, digits, dots, dashes, underscores, colons. No allow-list: models change. */
export function isValidModelId(model: unknown): model is string {
  return typeof model === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(model);
}

export function buildResponsesRequest(params: RequestParams): Result<ResponsesRequestBody, RequestProblem> {
  if (!isValidModelId(params.model)) return err("invalid_model");

  const maxOutputTokens = params.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  if (
    !Number.isInteger(maxOutputTokens) ||
    maxOutputTokens < MIN_OUTPUT_TOKENS ||
    maxOutputTokens > MAX_OUTPUT_TOKENS_CEILING
  ) {
    return err("invalid_max_output_tokens");
  }

  const effort = params.reasoningEffort ?? "low";
  if (!EFFORTS.includes(effort)) return err("invalid_effort");

  if (params.safetyIdentifier !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(params.safetyIdentifier)) {
    return err("invalid_safety_identifier");
  }

  const body: ResponsesRequestBody = {
    model: params.model,
    instructions: params.instructions,
    input: params.input,
    max_output_tokens: maxOutputTokens,
    store: false,
    reasoning: { effort },
    text: {
      format: {
        type: "json_schema",
        name: INSIGHT_FORMAT_NAME,
        strict: true,
        schema: buildInsightJsonSchema(),
      },
    },
  };
  if (params.safetyIdentifier !== undefined) body.safety_identifier = params.safetyIdentifier;
  return ok(body);
}

// ---------------------------------------------------------------------------
// Which server may receive the API key
// ---------------------------------------------------------------------------

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "host.docker.internal"];

/**
 * Decides where requests (and the key) are sent. Only two destinations are
 * allowed: OpenAI itself, or a plain-HTTP server on this machine (for the local
 * mock used by tests: 127.0.0.1, localhost or host.docker.internal). Anything
 * else is refused, so a mistyped or hostile OPENAI_BASE_URL secret can never
 * send the key to a third party. Returns the origin, without a trailing slash.
 */
export function resolveOpenAiBaseUrl(configured: string | undefined | null): Result<string, "invalid_base_url"> {
  if (configured === undefined || configured === null || configured === "") return ok(OPENAI_ORIGIN);

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return err("invalid_base_url");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return err("invalid_base_url");
  }
  if (url.pathname !== "/" && url.pathname !== "") return err("invalid_base_url");

  if (url.protocol === "https:" && url.hostname === "api.openai.com" && url.port === "") return ok(OPENAI_ORIGIN);
  if (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname)) return ok(url.origin);
  return err("invalid_base_url");
}

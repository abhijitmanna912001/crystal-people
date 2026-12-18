// @vitest-environment node
import { describe, expect, it } from "vitest";

import { buildInsightJsonSchema } from "./insight-schema.ts";
import {
  buildResponsesRequest,
  DEFAULT_MAX_OUTPUT_TOKENS,
  isValidModelId,
  MAX_OUTPUT_TOKENS_CEILING,
  MIN_OUTPUT_TOKENS,
  OPENAI_ORIGIN,
  resolveOpenAiBaseUrl,
  type ReasoningEffort,
  type RequestParams,
} from "./openai-request.ts";
import { buildInsightPrompt } from "./prompt.ts";
import { snapshot } from "./testing/fixtures.ts";

const prompt = buildInsightPrompt(snapshot());
const base: RequestParams = { model: "test-model-not-real", instructions: prompt.instructions, input: prompt.input };

function build(overrides: Partial<RequestParams> = {}) {
  return buildResponsesRequest({ ...base, ...overrides });
}

describe("buildResponsesRequest: the documented shape", () => {
  const result = build();
  const body = result.ok ? result.value : null;

  it("builds a request", () => {
    expect(result.ok).toBe(true);
  });

  it("sends the model it is given (the model name is configuration, not code)", () => {
    expect(body?.model).toBe("test-model-not-real");
  });

  it("asks for Structured Outputs under text.format, with a strict JSON schema and a name", () => {
    expect(body?.text.format).toEqual({
      type: "json_schema",
      name: "performance_insight",
      strict: true,
      schema: buildInsightJsonSchema(),
    });
  });

  it("does NOT use the legacy response_format or the older json_object mode", () => {
    expect(body).not.toHaveProperty("response_format");
    expect(JSON.stringify(body)).not.toContain("json_object");
  });

  it("sets store to false explicitly (the API default is true)", () => {
    expect(body?.store).toBe(false);
  });

  it("passes the rules as `instructions` and the data as input messages", () => {
    expect(body?.instructions).toBe(prompt.instructions);
    expect(body?.input).toEqual(prompt.input);
  });

  it("sets a generous max_output_tokens (it includes reasoning tokens) and low reasoning effort", () => {
    expect(body?.max_output_tokens).toBe(DEFAULT_MAX_OUTPUT_TOKENS);
    expect(body?.max_output_tokens).toBeGreaterThanOrEqual(MIN_OUTPUT_TOKENS);
    expect(body?.reasoning).toEqual({ effort: "low" });
  });

  it("offers no tools, no temperature and no previous response", () => {
    for (const key of ["tools", "tool_choice", "temperature", "top_p", "previous_response_id", "conversation", "background", "stream"]) {
      expect(body, key).not.toHaveProperty(key);
    }
  });

  it("omits safety_identifier unless given", () => {
    expect(body).not.toHaveProperty("safety_identifier");
  });

  it("serializes to JSON without loss", () => {
    expect(JSON.parse(JSON.stringify(body))).toEqual(body);
  });
});

describe("buildResponsesRequest: options", () => {
  it("passes a custom token budget and effort", () => {
    const result = build({ maxOutputTokens: 9000, reasoningEffort: "medium" });
    expect(result.ok && result.value.max_output_tokens).toBe(9000);
    expect(result.ok && result.value.reasoning.effort).toBe("medium");
  });

  it("passes a hashed safety identifier", () => {
    const result = build({ safetyIdentifier: "m_9f86d081884c7d659a2feaa0c55ad015" });
    expect(result.ok && result.value.safety_identifier).toBe("m_9f86d081884c7d659a2feaa0c55ad015");
  });

  it.each([
    ["an empty model", { model: "" }, "invalid_model"],
    ["a model with a space", { model: "gpt x" }, "invalid_model"],
    ["a model with a line break", { model: "gpt\nx" }, "invalid_model"],
    ["a model with a slash", { model: "openai/gpt" }, "invalid_model"],
    ["an over-long model", { model: "m".repeat(101) }, "invalid_model"],
    ["a model that is not text", { model: undefined as unknown as string }, "invalid_model"],
    [`fewer than ${MIN_OUTPUT_TOKENS} output tokens`, { maxOutputTokens: MIN_OUTPUT_TOKENS - 1 }, "invalid_max_output_tokens"],
    ["a fractional token budget", { maxOutputTokens: 100.5 }, "invalid_max_output_tokens"],
    ["a NaN token budget", { maxOutputTokens: Number.NaN }, "invalid_max_output_tokens"],
    ["an enormous token budget", { maxOutputTokens: MAX_OUTPUT_TOKENS_CEILING + 1 }, "invalid_max_output_tokens"],
    ["effort none (rejected by some models)", { reasoningEffort: "none" as unknown as ReasoningEffort }, "invalid_effort"],
    ["effort max", { reasoningEffort: "max" as unknown as ReasoningEffort }, "invalid_effort"],
    ["a safety id with a space", { safetyIdentifier: "a b" }, "invalid_safety_identifier"],
    ["a safety id that is an email", { safetyIdentifier: "person@example.invalid" }, "invalid_safety_identifier"],
    ["a safety id over 128 characters", { safetyIdentifier: "h".repeat(129) }, "invalid_safety_identifier"],
    ["an empty safety id", { safetyIdentifier: "" }, "invalid_safety_identifier"],
  ] as const)("rejects %s", (_name, overrides, problem) => {
    const result = build(overrides as Partial<RequestParams>);
    expect(result.ok ? null : result.error).toBe(problem);
  });

  it("accepts the smallest and largest token budgets", () => {
    expect(build({ maxOutputTokens: MIN_OUTPUT_TOKENS }).ok).toBe(true);
    expect(build({ maxOutputTokens: MAX_OUTPUT_TOKENS_CEILING }).ok).toBe(true);
  });
});

describe("isValidModelId", () => {
  it.each(["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra", "ft:gpt-6-luna:org:name:abc", "test-model-not-real", "o1"])(
    "accepts %s",
    (model) => {
      expect(isValidModelId(model)).toBe(true);
    },
  );

  it.each(["", "-gpt", " gpt", "gpt ", "gpt/x", "gpt\n", "gpt;rm", 5, null, undefined])("rejects %j", (model) => {
    expect(isValidModelId(model)).toBe(false);
  });
});

describe("resolveOpenAiBaseUrl: where the API key may be sent", () => {
  const resolve = (value: string | undefined | null) => resolveOpenAiBaseUrl(value);

  it("defaults to OpenAI when nothing is configured", () => {
    for (const unset of [undefined, null, ""]) {
      const result = resolve(unset);
      expect(result.ok && result.value).toBe(OPENAI_ORIGIN);
    }
  });

  it.each(["https://api.openai.com", "https://api.openai.com/"])("accepts OpenAI: %s", (url) => {
    const result = resolve(url);
    expect(result.ok && result.value).toBe("https://api.openai.com");
  });

  it.each([
    ["http://127.0.0.1:54399", "http://127.0.0.1:54399"],
    ["http://localhost:8080/", "http://localhost:8080"],
    ["http://host.docker.internal:54399", "http://host.docker.internal:54399"],
  ])("accepts a mock server on this machine: %s", (url, origin) => {
    const result = resolve(url);
    expect(result.ok && result.value).toBe(origin);
  });

  it.each([
    "http://api.openai.com",
    "https://api.openai.com:8443",
    "https://api.openai.com.evil.example",
    "https://evil.example",
    "https://evil.example/api.openai.com",
    "https://api.openai.com@evil.example",
    "https://user:pass@api.openai.com",
    "https://api.openai.com/v1",
    "https://api.openai.com/?x=1",
    "https://api.openai.com/#x",
    "https://127.0.0.1:54399",
    "http://169.254.169.254",
    "http://10.0.0.5:8080",
    "http://[::1]:8080",
    "http://localhost.evil.example",
    "http://127.0.0.1.evil.example",
    "ftp://127.0.0.1",
    "javascript:alert(1)",
    "api.openai.com",
    "not a url",
  ])("refuses %s, so the key can never be sent there", (url) => {
    const result = resolve(url);
    expect(result.ok ? null : result.error).toBe("invalid_base_url");
  });
});

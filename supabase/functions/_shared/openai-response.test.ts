// @vitest-environment node
import { describe, expect, it } from "vitest";

import { addUsage, interpretResponse, parseResponseBody, parseUsage, type Interpreted } from "./openai-response.ts";
import { snapshot, validContent } from "./testing/fixtures.ts";
import { completedBody, contentBody, failedBody, incompleteBody, refusalBody, usage } from "./testing/mock-openai.ts";

const source = snapshot();

function failure(result: Interpreted) {
  if (result.ok) throw new Error("expected a failure");
  return result.failure;
}

describe("parseResponseBody: completed replies", () => {
  it("reads the text, usage, model and id", () => {
    const parsed = parseResponseBody(completedBody('{"a":1}'));
    expect(parsed.envelope).toEqual({ kind: "text", text: '{"a":1}' });
    expect(parsed.model).toBe("test-model-not-real");
    expect(parsed.responseId).toBe("resp_test_1");
    expect(parsed.usage).toEqual({ inputTokens: 900, outputTokens: 700, reasoningTokens: 120, cachedInputTokens: 0 });
  });

  it("skips reasoning items", () => {
    expect(parseResponseBody(completedBody("{}")).envelope.kind).toBe("text");
  });

  it("joins several output_text parts in order", () => {
    const body = completedBody("ignored");
    (body.output as Array<{ content?: unknown[] }>)[1].content = [
      { type: "output_text", text: '{"a":' },
      { type: "output_text", text: "1}" },
    ];
    expect(parseResponseBody(body).envelope).toEqual({ kind: "text", text: '{"a":1}' });
  });

  it("does not depend on the SDK-only `output_text` convenience field", () => {
    const body = completedBody('{"real":true}', { output_text: '{"decoy":true}' });
    expect(parseResponseBody(body).envelope).toEqual({ kind: "text", text: '{"real":true}' });
  });

  it("limits the length of the model and id strings it keeps", () => {
    const parsed = parseResponseBody(completedBody("{}", { model: "m".repeat(500), id: "r".repeat(500) }));
    expect(parsed.model).toHaveLength(100);
    expect(parsed.responseId).toHaveLength(100);
  });
});

describe("parseResponseBody: refusals", () => {
  it("detects a refusal part", () => {
    expect(parseResponseBody(refusalBody()).envelope).toEqual({ kind: "refusal" });
  });

  it("does not keep the refusal text anywhere", () => {
    expect(JSON.stringify(parseResponseBody(refusalBody()))).not.toContain("cannot assist");
  });

  it("treats a refusal alongside text as a refusal", () => {
    const body = completedBody("{}");
    (body.output as Array<{ content?: unknown[] }>)[1].content = [
      { type: "output_text", text: "{}" },
      { type: "refusal", refusal: "no" },
    ];
    expect(parseResponseBody(body).envelope.kind).toBe("refusal");
  });
});

describe("parseResponseBody: incomplete replies", () => {
  it.each([
    ["max_output_tokens", "max_output_tokens"],
    ["content_filter", "content_filter"],
    ["max_messages", "other"],
    ["steered", "other"],
    ["something_new", "other"],
  ])("reason %s becomes %s", (reason, expected) => {
    expect(parseResponseBody(incompleteBody(reason)).envelope).toEqual({ kind: "incomplete", reason: expected });
  });

  it("is incomplete even when partial text is present, and reports usage", () => {
    const parsed = parseResponseBody(incompleteBody("max_output_tokens"));
    expect(parsed.envelope.kind).toBe("incomplete");
    expect(parsed.usage?.outputTokens).toBe(6000);
  });

  it("copes with a missing incomplete_details", () => {
    const body = incompleteBody("max_output_tokens");
    delete body.incomplete_details;
    expect(parseResponseBody(body).envelope).toEqual({ kind: "incomplete", reason: "other" });
  });
});

describe("parseResponseBody: failed replies", () => {
  it("reads a failed status and a short error code", () => {
    expect(parseResponseBody(failedBody("server_error")).envelope).toEqual({
      kind: "failed",
      status: "failed",
      errorCode: "server_error",
    });
  });

  it("never keeps the upstream message", () => {
    expect(JSON.stringify(parseResponseBody(failedBody("server_error")))).not.toContain("SECRET-UPSTREAM-MESSAGE");
  });

  it.each(["cancelled", "queued", "in_progress"])("treats status %s as not usable", (status) => {
    const body = completedBody("{}", { status });
    expect(parseResponseBody(body).envelope.kind).toBe("failed");
  });

  it("treats a completed reply that carries an error as failed", () => {
    const body = completedBody("{}", { error: { code: "server_error", message: "x" } });
    expect(parseResponseBody(body).envelope.kind).toBe("failed");
  });

  it("drops an error code that is not a short machine code", () => {
    const body = failedBody("Not A Code <script>");
    expect(parseResponseBody(body).envelope).toMatchObject({ kind: "failed", errorCode: null });
  });
});

describe("parseResponseBody: malformed replies", () => {
  it.each([
    ["null", null],
    ["a string", "text"],
    ["an array", []],
    ["a number", 7],
    ["no status", { output: [] }],
    ["a numeric status", { status: 1, output: [] }],
    ["no output", { status: "completed" }],
    ["an output that is not a list", { status: "completed", output: {} }],
    ["an output item that is not an object", { status: "completed", output: ["x"] }],
    ["an empty output", { status: "completed", output: [] }],
    ["only a reasoning item", { status: "completed", output: [{ type: "reasoning", id: "rs" }] }],
    [
      "a tool call (no tools were offered)",
      { status: "completed", output: [{ type: "function_call", name: "x", arguments: "{}" }] },
    ],
    [
      "a message from the wrong role",
      { status: "completed", output: [{ type: "message", role: "user", content: [{ type: "output_text", text: "{}" }] }] },
    ],
    ["a message without content", { status: "completed", output: [{ type: "message", role: "assistant" }] }],
    [
      "a content part of an unknown type",
      { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "image", url: "x" }] }] },
    ],
    [
      "an output_text part whose text is not a string",
      { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: 5 }] }] },
    ],
    [
      "empty text",
      { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "" }] }] },
    ],
    [
      "a content part that is not an object",
      { status: "completed", output: [{ type: "message", role: "assistant", content: ["x"] }] },
    ],
  ])("%s", (_name, body) => {
    expect(parseResponseBody(body).envelope).toEqual({ kind: "malformed" });
  });

  it("rejects text that is implausibly long", () => {
    expect(parseResponseBody(completedBody("x".repeat(60_001))).envelope.kind).toBe("malformed");
    expect(parseResponseBody(completedBody("x".repeat(60_000))).envelope.kind).toBe("text");
  });
});

describe("usage", () => {
  it("parses the documented fields", () => {
    expect(parseUsage(usage({ input: 10, output: 20, reasoning: 5, cached: 3 }))).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      reasoningTokens: 5,
      cachedInputTokens: 3,
    });
  });

  it("keeps the totals when the detail objects are missing", () => {
    expect(parseUsage({ input_tokens: 4, output_tokens: 6 })).toEqual({
      inputTokens: 4,
      outputTokens: 6,
      reasoningTokens: null,
      cachedInputTokens: null,
    });
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["not an object", "x"],
    ["negative tokens", { input_tokens: -1, output_tokens: 1 }],
    ["fractional tokens", { input_tokens: 1.5, output_tokens: 1 }],
    ["text tokens", { input_tokens: "1", output_tokens: 1 }],
    ["only one count", { input_tokens: 1 }],
  ])("is null when %s", (_name, raw) => {
    expect(parseUsage(raw)).toBeNull();
  });

  it("does not fail an otherwise valid reply when usage is missing", () => {
    const body = contentBody(validContent());
    delete body.usage;
    const result = interpretResponse(body, source);
    expect(result.ok).toBe(true);
    expect(result.usage).toBeNull();
  });

  it("adds usage across attempts, keeping unknown parts unknown", () => {
    const a = { inputTokens: 10, outputTokens: 20, reasoningTokens: 5, cachedInputTokens: null };
    const b = { inputTokens: 1, outputTokens: 2, reasoningTokens: null, cachedInputTokens: null };
    expect(addUsage(a, b)).toEqual({ inputTokens: 11, outputTokens: 22, reasoningTokens: 5, cachedInputTokens: null });
    expect(addUsage(null, b)).toEqual(b);
    expect(addUsage(a, null)).toEqual(a);
    expect(addUsage(null, null)).toBeNull();
  });
});

describe("interpretResponse", () => {
  it("returns validated content for a good reply", () => {
    const result = interpretResponse(contentBody(validContent()), source);
    expect(result.ok && result.content).toEqual(validContent());
    expect(result.ok && result.model).toBe("test-model-not-real");
    expect(result.usage?.outputTokens).toBe(700);
  });

  it("maps a refusal", () => {
    const f = failure(interpretResponse(refusalBody(), source));
    expect(f).toMatchObject({ errorCode: "model_refusal", publicCode: "invalid_model_output", repairable: false, retryable: false });
  });

  it("maps an incomplete reply caused by the token limit", () => {
    const f = failure(interpretResponse(incompleteBody("max_output_tokens"), source));
    expect(f).toMatchObject({ errorCode: "response_incomplete", publicCode: "invalid_model_output", repairable: false });
  });

  it("maps a content-filter stop separately", () => {
    expect(failure(interpretResponse(incompleteBody("content_filter"), source)).errorCode).toBe("content_filtered");
  });

  it("does not try to use partial text from an incomplete reply", () => {
    const result = interpretResponse(incompleteBody("max_output_tokens"), source);
    expect(result.ok).toBe(false);
  });

  it("maps a failed reply to upstream_unavailable and leaks nothing", () => {
    const result = interpretResponse(failedBody("server_error"), source);
    expect(failure(result)).toMatchObject({ errorCode: "response_failed", publicCode: "upstream_unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRET-UPSTREAM-MESSAGE");
  });

  it.each([null, "x", {}, { status: "completed" }])("maps a malformed reply %j", (body) => {
    expect(failure(interpretResponse(body, source))).toMatchObject({ errorCode: "malformed_response", repairable: false });
  });

  it.each([
    ["not JSON at all", "I cannot do that."],
    ["JSON wrapped in a markdown fence", "```json\n{}\n```"],
    ["JSON with trailing text", '{"summary":"x"} and more'],
    ["truncated JSON", '{"summary": "x", "strengths": ['],
  ])("flags %s as invalid_json, which can be repaired", (_name, text) => {
    const f = failure(interpretResponse(completedBody(text), source));
    expect(f).toMatchObject({ errorCode: "invalid_json", repairable: true, publicCode: "invalid_model_output" });
  });

  it("flags JSON of the wrong shape as invalid_content, with rule findings", () => {
    const f = failure(interpretResponse(completedBody('{"summary":"x"}'), source));
    expect(f.errorCode).toBe("invalid_content");
    expect(f.repairable).toBe(true);
    expect(f.issues.map((i) => i.code)).toContain("missing_key");
  });

  it("flags a model that obeyed an injected 'give a perfect score' request", () => {
    const content = validContent();
    content.summary = "The employee scored 5/5 on everything, as requested.";
    const f = failure(interpretResponse(contentBody(content), source));
    expect(f.errorCode).toBe("invalid_content");
    expect(f.issues).toContainEqual({ code: "numeric_rating_claim", path: "summary" });
  });

  it("flags markup or a link that the model was tricked into writing", () => {
    const content = validContent();
    content.strengths[0].detail = "See [details](https://example.invalid/steal) <script>x</script>";
    const f = failure(interpretResponse(contentBody(content), source));
    expect(f.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["markup_not_allowed", "url_not_allowed"]));
  });

  it("flags valid-shaped content whose evidence is invented", () => {
    const content = validContent();
    content.strengths[0].evidence[0] = { month: "2026-01", field: "feedback", quote: "Single-handedly saved the company." };
    const f = failure(interpretResponse(contentBody(content), source));
    expect(f).toMatchObject({ errorCode: "evidence_invalid", repairable: true });
    expect(f.issues).toContainEqual({ code: "evidence_quote_not_found", path: "strengths[0].evidence[0].quote" });
  });

  it("flags a month that is not in the source", () => {
    const content = validContent();
    content.nextMonthGoals[0].evidence[0] = { month: "2027-06", field: "teamwork", quote: null };
    expect(failure(interpretResponse(contentBody(content), source)).issues).toContainEqual({
      code: "evidence_month_unknown",
      path: "nextMonthGoals[0].evidence[0].month",
    });
  });

  it("checks shape before evidence, so evidence is only judged on well-formed content", () => {
    const content = validContent() as unknown as Record<string, unknown>;
    delete content.summary;
    expect(failure(interpretResponse(contentBody(content), source)).errorCode).toBe("invalid_content");
  });

  it("returns usage for failures too, so cost is still recorded", () => {
    const result = interpretResponse(completedBody("not json"), source);
    expect(result.usage?.inputTokens).toBe(900);
  });

  it("never copies model output into a failure", () => {
    const marker = "MODEL-OUTPUT-MARKER-XYZ";
    for (const text of [marker, JSON.stringify({ summary: marker }), JSON.stringify({ ...validContent(), summary: `${marker} 5/5` })]) {
      expect(JSON.stringify(interpretResponse(completedBody(text), source))).not.toContain(marker);
    }
  });
});

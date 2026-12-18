// Reading a Responses API reply, without trusting it.
//
// From OpenAI's documentation (see README.md): a reply has a `status`
// ("completed", "incomplete", "failed", "cancelled", "queued", "in_progress").
// An incomplete reply carries `incomplete_details.reason`
// ("max_output_tokens", "content_filter", ...). The text is in
// `output[]` -> message items -> `content[]` parts of type "output_text"
// (`text`) or "refusal" (`refusal`). `output_text` on the response object is an
// SDK-only convenience, so a plain fetch client must read the parts itself.
// A reasoning model also returns "reasoning" items, which are ignored.
// `usage` has input_tokens, output_tokens, input_tokens_details.cached_tokens
// and output_tokens_details.reasoning_tokens.
//
// Anything unexpected becomes a failure with a stable code. The refusal text,
// the model's raw output and any upstream message are never kept.

import { failure, type GenerationFailure } from "./errors.ts";
import { validateEvidenceAgainstSource } from "./evidence.ts";
import type { InsightContent } from "./insight-schema.ts";
import { validateInsightContent } from "./insight-validate.ts";
import type { ReviewSnapshot } from "./source-snapshot.ts";

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number | null;
  cachedInputTokens: number | null;
};

export type Envelope =
  | { kind: "text"; text: string }
  | { kind: "refusal" }
  | { kind: "incomplete"; reason: "max_output_tokens" | "content_filter" | "other" }
  | { kind: "failed"; status: string; errorCode: string | null }
  | { kind: "malformed" };

export type ParsedResponse = {
  envelope: Envelope;
  usage: Usage | null;
  model: string | null;
  responseId: string | null;
};

/** More than this is not an insight. The content limit is far lower. */
const MAX_TEXT_CHARS = 60000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function safeCode(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9_]{1,64}$/.test(value) ? value : null;
}

export function parseUsage(raw: unknown): Usage | null {
  if (!isRecord(raw)) return null;
  const inputTokens = count(raw.input_tokens);
  const outputTokens = count(raw.output_tokens);
  if (inputTokens === null || outputTokens === null) return null;
  const output = isRecord(raw.output_tokens_details) ? raw.output_tokens_details : {};
  const input = isRecord(raw.input_tokens_details) ? raw.input_tokens_details : {};
  return {
    inputTokens,
    outputTokens,
    reasoningTokens: count(output.reasoning_tokens),
    cachedInputTokens: count(input.cached_tokens),
  };
}

/** Sums usage across attempts. Null parts count as unknown, not zero. */
export function addUsage(a: Usage | null, b: Usage | null): Usage | null {
  if (a === null) return b;
  if (b === null) return a;
  const sum = (x: number | null, y: number | null) => (x === null && y === null ? null : (x ?? 0) + (y ?? 0));
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: sum(a.reasoningTokens, b.reasoningTokens),
    cachedInputTokens: sum(a.cachedInputTokens, b.cachedInputTokens),
  };
}

/** What kind of reply is this? */
export function parseResponseBody(body: unknown): ParsedResponse {
  const empty: ParsedResponse = { envelope: { kind: "malformed" }, usage: null, model: null, responseId: null };
  if (!isRecord(body)) return empty;

  const usage = parseUsage(body.usage);
  const model = typeof body.model === "string" ? body.model.slice(0, 100) : null;
  const responseId = typeof body.id === "string" ? body.id.slice(0, 100) : null;
  const done = (envelope: Envelope): ParsedResponse => ({ envelope, usage, model, responseId });

  const status = body.status;
  if (typeof status !== "string") return done({ kind: "malformed" });

  if (status === "incomplete") {
    const details = isRecord(body.incomplete_details) ? body.incomplete_details : {};
    const reason = details.reason === "max_output_tokens" || details.reason === "content_filter" ? details.reason : "other";
    return done({ kind: "incomplete", reason });
  }

  const errorCode = isRecord(body.error) ? safeCode(body.error.code) : null;
  if (status !== "completed" || (body.error !== null && body.error !== undefined)) {
    return done({ kind: "failed", status: status.slice(0, 32), errorCode });
  }

  if (!Array.isArray(body.output)) return done({ kind: "malformed" });

  let refused = false;
  const texts: string[] = [];
  for (const item of body.output) {
    if (!isRecord(item)) return done({ kind: "malformed" });
    if (item.type === "reasoning") continue;
    // No tools were offered. A tool call (or anything else) is not a valid reply.
    if (item.type !== "message" || item.role !== "assistant" || !Array.isArray(item.content)) {
      return done({ kind: "malformed" });
    }
    for (const part of item.content) {
      if (!isRecord(part)) return done({ kind: "malformed" });
      if (part.type === "refusal") refused = true;
      else if (part.type === "output_text" && typeof part.text === "string") texts.push(part.text);
      else return done({ kind: "malformed" });
    }
  }

  if (refused) return done({ kind: "refusal" });
  const text = texts.join("");
  if (texts.length === 0 || text.length === 0 || text.length > MAX_TEXT_CHARS) return done({ kind: "malformed" });
  return done({ kind: "text", text });
}

export type Interpreted =
  | { ok: true; content: InsightContent; usage: Usage | null; model: string | null; responseId: string | null }
  | { ok: false; failure: GenerationFailure; usage: Usage | null };

/**
 * Turns a reply into validated insight content, or a failure. Checks, in order:
 * the reply itself (refusal, incomplete, failed), that the text is JSON, the
 * shape and text rules, and finally every evidence reference against the source
 * reviews.
 */
export function interpretResponse(body: unknown, snapshot: ReviewSnapshot): Interpreted {
  const { envelope, usage, model, responseId } = parseResponseBody(body);
  const fail = (code: Parameters<typeof failure>[0], issues?: Parameters<typeof failure>[1]) => ({
    ok: false as const,
    failure: failure(code, issues),
    usage,
  });

  switch (envelope.kind) {
    case "refusal":
      return fail("model_refusal");
    case "incomplete":
      return fail(envelope.reason === "content_filter" ? "content_filtered" : "response_incomplete");
    case "failed":
      return fail("response_failed");
    case "malformed":
      return fail("malformed_response");
    case "text":
      break;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(envelope.text);
  } catch {
    return fail("invalid_json");
  }

  const shape = validateInsightContent(parsed);
  if (!shape.ok) return fail("invalid_content", { issues: shape.error });

  const evidenceIssues = validateEvidenceAgainstSource(shape.value, snapshot);
  if (evidenceIssues.length > 0) return fail("evidence_invalid", { issues: evidenceIssues });

  return { ok: true, content: shape.value, usage, model, responseId };
}

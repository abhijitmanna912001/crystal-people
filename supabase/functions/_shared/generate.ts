// Generating one insight: build the prompt, call the model, validate, and make
// at most ONE repair attempt when the output broke the content rules.
//
// Pure orchestration over injected pieces (fetch, clock, sleep, the key). It
// knows nothing about authorization, the database, cooldowns or caps; the Edge
// Function does that, then calls this. It also never saves anything.
//
// Repair: if the model's output was valid JSON that failed the shape, text or
// evidence rules (or was not JSON), the request is sent once more with the list
// of broken rules (codes and paths, not the output). A refusal, an incomplete
// reply, a content-filter stop or a transport failure is never repaired.
//
// One deadline for everything. `client.deadlineAt` is fixed by the caller before
// this function runs and is shared by the first request, its retries, the repair
// request and ITS retries. Nothing here resets or extends it. The repair is
// skipped (failure `deadline_exceeded`) if too little time is left to be worth it.

import { failure, type GenerationFailure } from "./errors.ts";
import { INSIGHT_SCHEMA_VERSION, type InsightContent } from "./insight-schema.ts";
import { callResponsesApi, hasTimeForAttempt, type ClientOptions } from "./openai-client.ts";
import { buildResponsesRequest, type ReasoningEffort } from "./openai-request.ts";
import { addUsage, interpretResponse, type Interpreted, type Usage } from "./openai-response.ts";
import { buildInsightPrompt, buildRepairPrompt, PROMPT_VERSION, type InsightPrompt } from "./prompt.ts";
import type { ReviewSnapshot } from "./source-snapshot.ts";

export type GenerateParams = {
  snapshot: ReviewSnapshot;
  /** From the OPENAI_MODEL function secret. */
  model: string;
  maxOutputTokens?: number;
  reasoningEffort?: ReasoningEffort;
  safetyIdentifier?: string;
  client: ClientOptions;
};

export type GenerateOutcome =
  | {
      ok: true;
      content: InsightContent;
      /** Summed over every request made, including a repair attempt. */
      usage: Usage | null;
      /** The model OpenAI reports it used (may be a dated snapshot of the configured name). */
      model: string | null;
      promptVersion: string;
      schemaVersion: string;
      repaired: boolean;
      /** HTTP requests sent, retries and the repair attempt included. */
      requests: number;
      latencyMs: number;
    }
  | {
      ok: false;
      failure: GenerationFailure;
      usage: Usage | null;
      repaired: boolean;
      requests: number;
      latencyMs: number;
    };

type Sent = { ok: true; interpreted: Interpreted } | { ok: false; failure: GenerationFailure };

export async function generateInsight(params: GenerateParams): Promise<GenerateOutcome> {
  const started = params.client.now();
  let usage: Usage | null = null;
  let requests = 0;
  let repaired = false;

  const latency = () => Math.max(0, params.client.now() - started);
  const failed = (reason: GenerationFailure): GenerateOutcome => ({
    ok: false,
    failure: reason,
    usage,
    repaired,
    requests,
    latencyMs: latency(),
  });

  const send = async (prompt: InsightPrompt): Promise<Sent> => {
    const request = buildResponsesRequest({
      model: params.model,
      instructions: prompt.instructions,
      input: prompt.input,
      maxOutputTokens: params.maxOutputTokens,
      reasoningEffort: params.reasoningEffort,
      safetyIdentifier: params.safetyIdentifier,
    });
    if (!request.ok) return { ok: false, failure: failure("invalid_model_config") };

    const called = await callResponsesApi(params.client, request.value);
    requests += called.attempts;
    if (!called.ok) return { ok: false, failure: called.failure };

    const interpreted = interpretResponse(called.json, params.snapshot);
    usage = addUsage(usage, interpreted.usage);
    return { ok: true, interpreted };
  };

  const succeeded = (interpreted: Extract<Interpreted, { ok: true }>): GenerateOutcome => ({
    ok: true,
    content: interpreted.content,
    usage,
    model: interpreted.model,
    promptVersion: PROMPT_VERSION,
    schemaVersion: INSIGHT_SCHEMA_VERSION,
    repaired,
    requests,
    latencyMs: latency(),
  });

  const first = await send(buildInsightPrompt(params.snapshot));
  if (!first.ok) return failed(first.failure);
  if (first.interpreted.ok) return succeeded(first.interpreted);
  if (!first.interpreted.failure.repairable) return failed(first.interpreted.failure);

  // One repair attempt, told which rules were broken, but only if it can fit in
  // what is left of the shared deadline. Otherwise the run ends here, and says why.
  if (!hasTimeForAttempt(params.client)) return failed(failure("deadline_exceeded"));
  repaired = true;
  const second = await send(buildRepairPrompt(params.snapshot, first.interpreted.failure.issues));
  if (!second.ok) return failed(second.failure);
  if (second.interpreted.ok) return succeeded(second.interpreted);
  return failed(second.interpreted.failure);
}

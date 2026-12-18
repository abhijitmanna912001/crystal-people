/**
 * A local stand-in for the OpenAI Responses API, for the Edge Function
 * integration tests. LOCAL ONLY: it listens on loopback, accepts any
 * non-empty bearer token, and never contacts the internet.
 *
 * The real function runs in the Supabase edge runtime (a container) and reaches
 * this server at http://host.docker.internal:<port>, which its OPENAI_BASE_URL
 * secret (supabase/functions/.env) points at. The function only accepts that
 * kind of URL, or OpenAI's own.
 *
 * In the default "ok" scenario the server behaves like a faithful model: it reads
 * the review data out of the request it received and answers with an insight
 * whose evidence quotes are verbatim pieces of that data. So the whole pipeline
 * (prompt, strict output, validation, evidence check, database save) runs for real.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";

import { completedBody, contentBody, incompleteBody, refusalBody } from "../../supabase/functions/_shared/testing/mock-openai.ts";

export const MOCK_PORT = 54399;

export type Scenario = "ok" | "refusal" | "incomplete" | "invalid" | "http500" | "slow";

export type SeenRequest = {
  path: string;
  hasBearer: boolean;
  body: Record<string, unknown>;
};

type Review = { month: string; feedback: string };

/** The reviews the function put in the prompt, read back from the request. */
function reviewsIn(body: Record<string, unknown>): Review[] {
  const input = body.input as Array<{ content: string }> | undefined;
  const message = input?.[0]?.content ?? "";
  const start = message.indexOf("<review_data>");
  const end = message.indexOf("</review_data>");
  if (start < 0 || end < 0) return [];
  const data = JSON.parse(message.slice(start + "<review_data>".length, end)) as { reviews: Review[] };
  return data.reviews;
}

/** A valid insight for exactly these reviews, quoting them verbatim. */
function insightFor(reviews: Review[]) {
  const first = reviews[0];
  const last = reviews[reviews.length - 1];
  const quote = (review: Review) => review.feedback.slice(0, Math.min(40, review.feedback.length));
  const ref = (review: Review) => ({ month: review.month, field: "feedback" as const, quote: quote(review) });
  return {
    summary: "Across the reviewed months the employee shows steady, reliable work with room to grow in a few areas.",
    strengths: [
      { title: "Consistent delivery", detail: "The reviews describe dependable work over the period.", evidence: [ref(first)] },
      { title: "Recent progress", detail: "The latest review points to continued good work.", evidence: [ref(last)] },
    ],
    improvementAreas: [
      { title: "Planning ahead", detail: "The reviews suggest planning and communication could be sharper.", evidence: [ref(first), ref(last)] },
    ],
    nextMonthGoals: [
      {
        goal: "Agree one concrete priority with the manager at the start of the month.",
        rationale: "The reviews point to planning as the main area to develop.",
        successMeasure: "The priority is written down and reviewed at month end.",
        evidence: [ref(first)],
      },
      {
        goal: "Share a short progress note halfway through the month.",
        rationale: "The latest review shows work that benefits from earlier visibility.",
        successMeasure: "The manager confirms the note arrived on time.",
        evidence: [ref(last)],
      },
    ],
  };
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

export type MockOpenAi = {
  /** Every request received, oldest first. Review text only; the key is never recorded. */
  requests: SeenRequest[];
  /** Queue scenarios for the next requests; once empty, "ok" is used. */
  queue(...scenarios: Scenario[]): void;
  /** How long the "slow" scenario waits. */
  setSlowMs(ms: number): void;
  reset(): void;
  stop(): Promise<void>;
};

export async function startMockOpenAi(port = MOCK_PORT): Promise<MockOpenAi> {
  const requests: SeenRequest[] = [];
  const queue: Scenario[] = [];
  let slowMs = 1500;

  const server: Server = createServer(async (request, response) => {
    const send = (status: number, json: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(json));
    };
    try {
      if (request.method !== "POST" || request.url !== "/v1/responses") return send(404, { error: { code: "not_found" } });
      const hasBearer = /^Bearer \S+$/.test(request.headers.authorization ?? "");
      const body = await readBody(request);
      requests.push({ path: request.url, hasBearer, body });
      if (!hasBearer) return send(401, { error: { code: "invalid_api_key", message: "no key" } });

      const scenario = queue.shift() ?? "ok";
      const model = typeof body.model === "string" ? body.model : "unknown";
      if (scenario === "slow") await new Promise((resolve) => setTimeout(resolve, slowMs));
      switch (scenario) {
        case "refusal":
          return send(200, refusalBody());
        case "incomplete":
          return send(200, incompleteBody("max_output_tokens"));
        case "invalid":
          return send(200, completedBody("Sure, here is your insight!"));
        case "http500":
          return send(500, { error: { code: "server_error", message: "mock upstream failure" } });
        default:
          return send(200, contentBody(insightFor(reviewsIn(body)), { model }));
      }
    } catch {
      return send(400, { error: { code: "bad_request" } });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Loopback only. The edge runtime container reaches it as host.docker.internal.
    server.listen(port, process.env.MOCK_OPENAI_HOST ?? "127.0.0.1", resolve);
  });

  return {
    requests,
    queue: (...scenarios) => void queue.push(...scenarios),
    setSlowMs: (ms) => void (slowMs = ms),
    reset: () => {
      requests.length = 0;
      queue.length = 0;
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

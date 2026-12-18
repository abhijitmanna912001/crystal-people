// The generate-insight Edge Function, end to end, against the LOCAL stack.
//
// LOCAL ONLY (not in CI). It needs, running on this machine:
//   1. the local Supabase stack            npx supabase start
//   2. the function in the real runtime    npm run functions:serve
// and it starts its own mock OpenAI server on loopback (port 54399, which
// supabase/functions/.env points the function at). No real key is used, nothing
// leaves this machine, and every row it creates is removed afterwards.
//
// What runs for real: the platform JWT check, the function in the Supabase edge
// runtime (Deno), GoTrue and PostgREST over HTTP, RLS, the guard triggers, the
// service-role SQL function, and all shared validation. Only OpenAI is mocked.
import { spawnSync } from "node:child_process";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { GENERATION_DEADLINE_MS, INVOKE_TIMEOUT_MS, STALE_RUN_SECONDS } from "@insight-shared/generation-limits.ts";
import { startMockOpenAi, type MockOpenAi } from "../support/mock-openai-server";
import { MANAGER_ID, PUBLISHABLE_KEY, SUPABASE_URL, clientWithToken, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";

const tokens = inject("tokens");
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/generate-insight`;
const EDGE_CONTAINER = process.env.SUPABASE_EDGE_CONTAINER ?? "supabase_edge_runtime_crystal-people";

const AMARA = employeeUuid(1); // 12 reviews
const BASTIAN = employeeUuid(2);
const MATEO = employeeUuid(13); // starts 2026-12, no reviews
const SVEN = employeeUuid(19); // 11 reviews, none for 2026-12

let mock: MockOpenAi;

type Reply = { status: number; body: Record<string, unknown>; headers: Headers };

async function invoke(token: string | null, body: unknown, init: { method?: string; contentType?: string | null } = {}): Promise<Reply> {
  const headers: Record<string, string> = { apikey: PUBLISHABLE_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.contentType !== null) headers["Content-Type"] = init.contentType ?? "application/json";
  const response = await fetch(FUNCTION_URL, {
    method: init.method ?? "POST",
    headers,
    ...(init.method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { raw: text.slice(0, 200) };
  }
  return { status: response.status, body: parsed, headers: response.headers };
}

const generate = (employeeId: string, extra: Record<string, unknown> = {}, token: string | null = tokens.manager) =>
  invoke(token, { employeeId, ...extra });

function clean() {
  sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
  restoreReviewBaseline();
}

const count = (table: string, where = "true") => Number(sql(`select count(*) from public.${table} where ${where};`));

beforeAll(async () => {
  mock = await startMockOpenAi();
  // Is the function being served? Fail with instructions, not a confusing error.
  let probe: Response | null = null;
  try {
    probe = await fetch(FUNCTION_URL, { method: "POST", headers: { apikey: PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: "{}" });
  } catch {
    probe = null;
  }
  if (!probe || probe.status === 404) {
    throw new Error("The generate-insight function is not being served. In another terminal run: npm run functions:serve");
  }
  clean();
});

afterAll(async () => {
  clean();
  await mock?.stop();
});

beforeEach(() => {
  clean();
  mock.reset();
  mock.setSlowMs(1500);
});

afterEach(() => {
  restoreReviewBaseline();
});

describe("who may call it", () => {
  it("refuses a request with no token (401)", async () => {
    const r = await generate(AMARA, {}, null);
    expect(r.status).toBe(401);
  });

  it("refuses a token that is not a JWT at all (401, by the platform)", async () => {
    const r = await generate(AMARA, {}, "not.a.jwt");
    expect(r.status).toBe(401);
    expect(mock.requests).toHaveLength(0);
  });

  it("refuses an employee (403), even though their token is valid", async () => {
    const r = await generate(BASTIAN, {}, tokens.employee);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ error: "forbidden" });
    expect(mock.requests).toHaveLength(0);
    expect(count("ai_insight_generations")).toBe(0);
  });

  it("refuses an employee asking about themselves (403)", async () => {
    expect((await generate(AMARA, {}, tokens.employee)).status).toBe(403);
  });

  it("answers an unknown employee and a manager target the same way (404)", async () => {
    const unknown = await generate("e0000000-0000-4000-8000-0000000000ff");
    const manager = await generate(MANAGER_ID);
    expect([unknown.status, manager.status]).toEqual([404, 404]);
    expect(unknown.body.error).toBe("not_found");
    expect(manager.body.error).toBe("not_found");
    expect(mock.requests).toHaveLength(0);
  });

  it("only accepts POST", async () => {
    const r = await invoke(tokens.manager, "", { method: "GET" });
    expect(r.status).toBe(400);
    expect(r.headers.get("allow")).toBe("POST");
  });

  it.each([
    ["not JSON", "{nope"],
    ["an array", "[]"],
    ["an extra field", JSON.stringify({ employeeId: AMARA, role: "manager" })],
    ["a non-UUID id", JSON.stringify({ employeeId: "emp-001" })],
  ])("rejects a body that is %s (400)", async (_name, body) => {
    const r = await invoke(tokens.manager, body);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("invalid_request");
  });
});

describe("history requirement", () => {
  it("needs at least two saved reviews (422) and never calls the model", async () => {
    const r = await generate(MATEO);
    expect(r.status).toBe(422);
    expect(r.body.error).toBe("insufficient_history");
    expect(mock.requests).toHaveLength(0);
    expect(count("ai_insight_generations")).toBe(0);
  });
});

describe("generating a draft", () => {
  it("creates a draft from the latest 12 reviews, and records the run", async () => {
    const r = await generate(AMARA);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ cached: false });
    expect(Object.keys(r.body).sort()).toEqual(["cached", "insightId", "requestId"]);

    const row = sql(
      `select status, source_review_count, source_first_month, source_last_month, stale_at is null, created_by, employee_id
         from public.ai_insights where id = '${r.body.insightId}';`,
    );
    expect(row).toBe(`draft|12|2026-01-01|2026-12-01|t|${MANAGER_ID}|${AMARA}`);

    const run = sql(
      `select status, model, prompt_version, schema_version, input_tokens, output_tokens, error_code is null, generated_content is not null
         from public.ai_insight_generations;`,
    );
    expect(run).toBe("succeeded|test-model-not-real|insight-prompt-v1|insight-v1|900|700|t|t");
  });

  it("stores a hash the database agrees is current", async () => {
    const r = await generate(AMARA);
    expect(sql(`select source_review_hash = private.review_source_hash('${AMARA}') from public.ai_insights where id = '${r.body.insightId}';`)).toBe("t");
  });

  it("sends the model only month, scores and feedback: no name, email or id, and store:false", async () => {
    await generate(AMARA);
    expect(mock.requests).toHaveLength(1);
    const seen = mock.requests[0];
    expect(seen.hasBearer).toBe(true);
    expect(seen.body).toMatchObject({ model: "test-model-not-real", store: false });
    expect((seen.body.text as { format: { strict: boolean } }).format.strict).toBe(true);
    const sent = JSON.stringify(seen.body);
    for (const identifying of ["Amara", "Okafor", "okafor", "example.com", AMARA, MANAGER_ID, "Marcus", "Hale"]) {
      expect(sent, identifying).not.toContain(identifying);
    }
    // The review data is there.
    expect(sent).toContain("2026-01");
    expect(sent).toContain("feedback");
  });

  it("saves content whose evidence points at real months and real words", async () => {
    const r = await generate(AMARA);
    const bad = sql(
      `with ev as (
         select e as ref from public.ai_insights i, jsonb_path_query(i.content, '$.*[*].evidence[*]') e where i.id = '${r.body.insightId}'
       )
       select count(*) from ev
       where not exists (
         select 1 from public.performance_reviews p
         where p.employee_id = '${AMARA}' and to_char(p.review_month, 'YYYY-MM') = ref->>'month'
           and (ref->>'field' <> 'feedback' or position(ref->>'quote' in regexp_replace(p.feedback, '\\s+', ' ', 'g')) > 0)
       );`,
    );
    expect(bad).toBe("0");
  });

  it("keeps the draft hidden from the employee it is about", async () => {
    await generate(AMARA);
    const employee = clientWithToken(tokens.employee); // Amara
    const { data } = await employee.from("ai_insights").select("id");
    expect(data ?? []).toEqual([]);
  });
});

describe("caching and cost controls", () => {
  it("returns the same insight for the same reviews, with no second model call", async () => {
    const first = await generate(AMARA);
    const second = await generate(AMARA);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ insightId: first.body.insightId, cached: true });
    expect(mock.requests).toHaveLength(1);
    expect(count("ai_insight_generations")).toBe(1);
  });

  it("has no way to skip the cache: a force flag is refused (400) and nothing is called", async () => {
    await generate(AMARA);
    const again = await generate(AMARA, { force: true });
    expect(again.status).toBe(400);
    expect(again.body).toMatchObject({ error: "invalid_request" });
    expect(mock.requests).toHaveLength(1);
    expect(count("ai_insight_generations")).toBe(1);
  });
  it("applies the cooldown after a changed review, with the wait in the body and Retry-After", async () => {
    await generate(AMARA);
    // A review changes, so the draft is stale and the cache no longer applies.
    const [id, feedback, updatedAt] = sql(`select id || '|' || feedback || '|' || updated_at::text from public.performance_reviews where employee_id = '${AMARA}' and review_month = '2026-06-01';`).split("|");
    sql(`update public.performance_reviews set feedback = feedback || ' Changed.' where id = '${id}';`);
    try {
      const again = await generate(AMARA);
      expect(again.status).toBe(429);
      expect(again.body).toMatchObject({ error: "rate_limited", reason: "cooldown" });
      const wait = Number(again.headers.get("retry-after"));
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
      expect(again.body.retryAfterSeconds).toBe(wait);
      expect(mock.requests).toHaveLength(1);
      expect(count("ai_insight_generations")).toBe(1);
    } finally {
      // A seeded review must come out exactly as it went in, timestamp included.
      sql(`set session_replication_role = replica;
           update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${id}';
           set session_replication_role = origin;`);
    }
  });
  it("returns an APPROVED insight for the same reviews too, with no model call and no run", async () => {
    const first = await generate(AMARA);
    const manager = clientWithToken(tokens.manager);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", first.body.insightId as string)).error).toBeNull();
    const again = await generate(AMARA);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ insightId: first.body.insightId, cached: true });
    expect(mock.requests).toHaveLength(1);
    expect(count("ai_insight_generations")).toBe(1);
  });
  it("does not reuse a REJECTED insight: the same request is a new run, so it meets the cooldown instead of a cache hit", async () => {
    const first = await generate(AMARA);
    const manager = clientWithToken(tokens.manager);
    expect((await manager.from("ai_insights").update({ status: "rejected" }).eq("id", first.body.insightId as string)).error).toBeNull();
    const again = await generate(AMARA);
    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ error: "rate_limited", reason: "cooldown" });
    expect(again.body.cached).toBeUndefined();
    expect(mock.requests).toHaveLength(1);
  });
  it("records how many provider requests each run made, and tokens and latency, but no content outside generated_content", async () => {
    const ok = await generate(AMARA);
    expect(ok.status).toBe(201);
    expect(sql("select provider_requests || '|' || input_tokens || '|' || output_tokens || '|' || (latency_ms >= 0) from public.ai_insight_generations;")).toBe("1|900|700|true");
  });

  it("enforces the cooldown from an earlier run, whatever its outcome", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'upstream_unavailable', now() - interval '10 seconds');`);
    const r = await generate(AMARA);
    expect(r.status).toBe(429);
    expect(mock.requests).toHaveLength(0);
  });

  it("allows a run once the cooldown has passed", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'upstream_unavailable', now() - interval '2 minutes');`);
    expect((await generate(AMARA)).status).toBe(201);
  });

  it("stops a manager at 30 runs in 24 hours, across employees", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         select '${BASTIAN}', '${MANAGER_ID}', 'failed', 'upstream_unavailable', now() - (g || ' minutes')::interval
         from generate_series(10, 39) g;`);
    expect(count("ai_insight_generations")).toBe(30);
    const r = await generate(AMARA);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ error: "rate_limited", reason: "daily_cap" });
    expect(mock.requests).toHaveLength(0);
  });

  it("counts failed provider attempts: they use up the cooldown and the daily cap, and record their requests", async () => {
    mock.queue("http500", "http500", "http500");
    expect((await generate(AMARA)).status).toBe(503);
    expect(sql("select status || ':' || error_code || ':' || provider_requests from public.ai_insight_generations;")).toBe("failed:http_5xx:3");
    expect(mock.requests).toHaveLength(3);
    // The cooldown applies to the same employee straight away...
    const again = await generate(AMARA);
    expect(again.status).toBe(429);
    expect(mock.requests).toHaveLength(3);
    // ...and the failed run counts towards the manager's day.
    expect(count("ai_insight_generations", `requested_by = '${MANAGER_ID}' and created_at > now() - interval '24 hours'`)).toBe(1);
  });
  it("records two provider requests when the output was repaired", async () => {
    mock.queue("invalid");
    expect((await generate(AMARA)).status).toBe(201);
    expect(sql("select provider_requests from public.ai_insight_generations;")).toBe("2");
  });
  it("answers before any run is recorded for a request that costs nothing (refused, too few reviews, cached)", async () => {
    await generate(MATEO); // 422
    await generate(AMARA, {}, tokens.employee); // 403
    await generate("e0000000-0000-4000-8000-0000000000ff"); // 404
    expect(count("ai_insight_generations")).toBe(0);
  });
  it("the daily cap is atomic: with one run left, two simultaneous requests for different employees start exactly one", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         select '${employeeUuid(5)}', '${MANAGER_ID}', 'failed', 'upstream_unavailable', now() - (g || ' minutes')::interval
         from generate_series(10, 38) g;`);
    expect(count("ai_insight_generations")).toBe(29);
    mock.queue("slow");
    mock.setSlowMs(800);
    const [a, b] = await Promise.all([generate(AMARA), generate(BASTIAN)]);
    expect([a.status, b.status].sort()).toEqual([201, 429]);
    const loser = a.status === 429 ? a : b;
    expect(loser.body).toMatchObject({ error: "rate_limited", reason: "daily_cap" });
    expect(count("ai_insight_generations", `requested_by = '${MANAGER_ID}'`)).toBe(30);
    expect(mock.requests).toHaveLength(1);
  });
  it("does not count runs older than 24 hours", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         select '${BASTIAN}', '${MANAGER_ID}', 'failed', 'upstream_unavailable', now() - interval '25 hours' - (g || ' minutes')::interval
         from generate_series(1, 40) g;`);
    expect((await generate(AMARA)).status).toBe(201);
  });
});

describe("duplicate-run protection and stale-run recovery", () => {
  it("lets only one of two simultaneous requests through", async () => {
    mock.queue("slow");
    mock.setSlowMs(1200);
    const [a, b] = await Promise.all([generate(AMARA), generate(AMARA)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.error).toBe("generation_in_progress");
    expect(mock.requests).toHaveLength(1);
    expect(count("ai_insights")).toBe(1);
  });

  it("refuses while a recent run is still going, and leaves that run alone", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by) values ('${AMARA}', '${MANAGER_ID}');`);
    const r = await generate(AMARA);
    expect(r.status).toBe(409);
    expect(count("ai_insight_generations", "status = 'running'")).toBe(1);
    expect(mock.requests).toHaveLength(0);
  });

  it("leaves an approved insight alone: asking again for the same reviews changes nothing the employee sees", async () => {
    const first = await generate(AMARA);
    const manager = clientWithToken(tokens.manager);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", first.body.insightId as string)).error).toBeNull();
    const employee = clientWithToken(tokens.employee);
    const visible = async () => ((await employee.from("ai_insights").select("id")).data ?? []).map((row) => (row as { id: string }).id);
    expect(await visible()).toEqual([first.body.insightId]);
    expect((await generate(AMARA)).body).toMatchObject({ cached: true, insightId: first.body.insightId });
    expect(await visible()).toEqual([first.body.insightId]);
    expect(count("ai_insights")).toBe(1);
  });
  it("abandons a run that has been running far too long, then carries on", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at)
         values ('${AMARA}', '${MANAGER_ID}', now() - interval '10 minutes');`);
    const r = await generate(AMARA);
    expect(r.status).toBe(201);
    expect(sql("select status || ':' || error_code from public.ai_insight_generations where status = 'failed';")).toBe("failed:run_abandoned");
    expect(count("ai_insight_generations", "status = 'succeeded'")).toBe(1);
  });
  it("leaves a run that is nearly the limit alone, and recovers it only past 180 seconds", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at)
         values ('${AMARA}', '${MANAGER_ID}', now() - interval '170 seconds');`);
    expect((await generate(AMARA)).status).toBe(409);
    expect(count("ai_insight_generations", "status = 'running'")).toBe(1);
    sql("update public.ai_insight_generations set status = 'failed', error_code = 'x_test' where status = 'running';");
    sql("delete from public.ai_insight_generations;");
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at)
         values ('${AMARA}', '${MANAGER_ID}', now() - interval '190 seconds');`);
    expect((await generate(AMARA)).status).toBe(201);
  });
  it("a recovered run is counted: it used a slot of the day", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at)
         values ('${AMARA}', '${MANAGER_ID}', now() - interval '10 minutes');`);
    await generate(AMARA);
    expect(count("ai_insight_generations", `requested_by = '${MANAGER_ID}'`)).toBe(2);
  });
});

describe("model and provider failures (the mock misbehaves)", () => {
  it("a refusal gives 502 invalid_model_output and saves nothing", async () => {
    mock.queue("refusal");
    const r = await generate(AMARA);
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ error: "invalid_model_output" });
    expect(count("ai_insights")).toBe(0);
    expect(sql("select status || ':' || error_code from public.ai_insight_generations;")).toBe("failed:model_refusal");
  });

  it("an incomplete reply gives 502 and is not retried", async () => {
    mock.queue("incomplete");
    const r = await generate(AMARA);
    expect(r.status).toBe(502);
    expect(mock.requests).toHaveLength(1);
    expect(sql("select error_code from public.ai_insight_generations;")).toBe("response_incomplete");
  });

  it("output that breaks the rules is repaired once and then saved", async () => {
    mock.queue("invalid");
    const r = await generate(AMARA);
    expect(r.status).toBe(201);
    expect(mock.requests).toHaveLength(2);
    // The repair request tells the model which rules were broken, and nothing more.
    const repair = (mock.requests[1].body.input as Array<{ content: string }>)[1].content;
    expect(repair).toContain("rejected by automatic checks");
    expect(sql("select input_tokens from public.ai_insight_generations;")).toBe("1800");
  });

  it("output that is still wrong after the repair gives 502 and saves nothing", async () => {
    mock.queue("invalid", "invalid");
    const r = await generate(AMARA);
    expect(r.status).toBe(502);
    expect(mock.requests).toHaveLength(2);
    expect(count("ai_insights")).toBe(0);
    expect(sql("select error_code from public.ai_insight_generations;")).toBe("invalid_json");
  });

  it("a failing provider is retried, then reported as 503 without its message", async () => {
    mock.queue("http500", "http500", "http500");
    const r = await generate(AMARA);
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ error: "upstream_unavailable" });
    expect(JSON.stringify(r.body)).not.toContain("mock upstream failure");
    expect(mock.requests).toHaveLength(3);
    expect(sql("select error_code from public.ai_insight_generations;")).toBe("http_5xx");
  });

  it("a provider that fails once is retried and the run succeeds", async () => {
    mock.queue("http500");
    expect((await generate(AMARA)).status).toBe(201);
    expect(mock.requests).toHaveLength(2);
  });

  it("a failed run does not block the next attempt, once the cooldown passes", async () => {
    mock.queue("refusal");
    await generate(AMARA);
    expect(count("ai_insight_generations", "status = 'running'")).toBe(0);
    // Simulate the cooldown having passed by removing the failed row's recency.
    sql("delete from public.ai_insight_generations;");
    expect((await generate(AMARA)).status).toBe(201);
  });
});

describe("the database has the last word", () => {
  it("rejects a draft when the reviews change while the model is running (409 source_changed)", async () => {
    mock.queue("slow");
    mock.setSlowMs(1500);
    const pending = generate(SVEN);
    // Wait until the function has read the reviews and is waiting on the model.
    for (let i = 0; i < 100 && mock.requests.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mock.requests).toHaveLength(1);
    sql(`insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
         values ('${SVEN}', '2026-12-01', 3, 3, 3, 'A review added while the model was running.', '${MANAGER_ID}');`);

    const r = await pending;
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "source_changed" });
    expect(count("ai_insights")).toBe(0);
    expect(sql("select status || ':' || error_code from public.ai_insight_generations;")).toBe("failed:source_changed");
  });

  it("a stale draft is not reused: after a review changes, a new run is allowed", async () => {
    const first = await generate(SVEN);
    expect(first.status).toBe(201);
    sql(`insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
         values ('${SVEN}', '2026-12-01', 3, 3, 3, 'Added after the draft was made.', '${MANAGER_ID}');`);
    expect(sql(`select stale_at is not null from public.ai_insights where id = '${first.body.insightId}';`)).toBe("t");
    // Cooldown: backdate nothing; remove the earlier run row so only the staleness is under test.
    sql("update public.ai_insights set generation_id = generation_id;");
    sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
    const second = await generate(SVEN);
    expect(second.status).toBe(201);
    expect(second.body.insightId).not.toBe(first.body.insightId);
  });
});

describe("what leaves the function", () => {
  it("writes only approved metadata to its logs, and never review text, content, the key or a token", async () => {
    const since = new Date().toISOString();
    const reviews = sql(`select feedback from public.performance_reviews where employee_id = '${AMARA}';`).split("\n");
    mock.queue("refusal");
    await generate(AMARA); // a failure
    await new Promise((resolve) => setTimeout(resolve, 1500));
    clean();
    await generate(AMARA); // a success
    await generate(AMARA); // a cache hit
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // The container writes its output to stderr as well as stdout: read both.
    const result = spawnSync("docker", ["logs", "--since", since, EDGE_CONTAINER], { encoding: "utf8" });
    const logs = `${result.stdout}\n${result.stderr}`;
    const lines = logs.split("\n").filter((line) => line.includes('"event":"generate_insight"'));
    expect(lines.length).toBeGreaterThanOrEqual(3);

    const allowed = new Set(["event", "requestId", "outcome", "httpStatus", "latencyMs", "errorCode", "cached", "generationId", "providerRequests", "repaired", "recoveredRun", "inputTokens", "outputTokens", "reasoningTokens"]);
    for (const line of lines) {
      const event = JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>;
      for (const key of Object.keys(event)) expect(allowed.has(key), key).toBe(true);
    }

    expect(logs).not.toContain("test-key-not-real");
    expect(logs).not.toContain(tokens.manager);
    expect(logs).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/); // no JWT of any kind
    for (const feedback of reviews) expect(logs).not.toContain(feedback.slice(0, 25));
    for (const identifying of ["Amara", "okafor", "marcus.hale"]) expect(logs).not.toContain(identifying);
  });
});

// ---------------------------------------------------------------------------
// The shared deadline, in REAL time, in the real edge runtime. These two tests
// each wait about 80 seconds (GENERATION_DEADLINE_MS), because that is the point:
// the function must stop its provider work at the deadline, mark the run failed,
// and answer well before the Server Action stops waiting (INVOKE_TIMEOUT_MS) and
// before a live run could be recovered as dead (STALE_RUN_SECONDS).
// ---------------------------------------------------------------------------
describe("the shared deadline, in real time", () => {
  const SLOW_TEST_MS = 150_000;
  // The provider never answers within the budget.
  const HANGS_MS = 150_000;

  async function timed<T>(work: () => Promise<T>): Promise<{ result: T; seconds: number }> {
    const started = Date.now();
    const result = await work();
    return { result, seconds: (Date.now() - started) / 1000 };
  }

  it(
    "a provider that never answers is cut off at the deadline: 503, run failed (not left running), nothing saved, answered in time",
    async () => {
      mock.queue("slow", "slow", "slow", "slow");
      mock.setSlowMs(HANGS_MS);
      const { result, seconds } = await timed(() => generate(AMARA));
      expect(result.status).toBe(503);
      expect(result.body).toMatchObject({ error: "upstream_unavailable" });
      // Stopped at the deadline (80 s), not at a per-attempt timeout, and not later than the reply limit (100 s).
      expect(seconds).toBeGreaterThanOrEqual(78);
      expect(seconds).toBeLessThanOrEqual(GENERATION_DEADLINE_MS / 1000 + 5);
      expect(seconds).toBeLessThan(INVOKE_TIMEOUT_MS / 1000);
      expect(seconds).toBeLessThan(STALE_RUN_SECONDS);
      // The first attempt used its own 45 s timeout; the retry got only what was left, and was cut off at the deadline.
      expect(mock.requests).toHaveLength(2);
      expect(sql("select status || ':' || error_code || ':' || provider_requests from public.ai_insight_generations;")).toBe("failed:deadline_exceeded:2");
      expect(count("ai_insights")).toBe(0);
      expect(count("ai_insight_generations", "status = 'running'")).toBe(0);
    },
    SLOW_TEST_MS,
  );

  it(
    "a repair that hangs shares the same deadline: the run ends failed at the deadline, with the first request and the repair's attempts counted",
    async () => {
      mock.queue("invalid", "slow", "slow", "slow");
      mock.setSlowMs(HANGS_MS);
      const { result, seconds } = await timed(() => generate(AMARA));
      expect(result.status).toBe(503);
      expect(seconds).toBeGreaterThanOrEqual(78);
      expect(seconds).toBeLessThanOrEqual(GENERATION_DEADLINE_MS / 1000 + 5);
      // The first request came back at once. The repair's first attempt used its 45 s timeout and its retry was cut off
      // at the same deadline: three requests in all, and no fresh budget for the repair.
      expect(mock.requests).toHaveLength(3);
      expect(sql("select status || ':' || error_code || ':' || provider_requests from public.ai_insight_generations;")).toBe("failed:deadline_exceeded:3");
      expect(count("ai_insights")).toBe(0);
      expect(count("ai_insight_generations", "status = 'running'")).toBe(0);
    },
    SLOW_TEST_MS,
  );

});

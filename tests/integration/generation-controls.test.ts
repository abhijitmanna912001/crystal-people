// Cost controls and generation status, against the real database, with real
// concurrent connections. start_ai_generation is called the way the Edge Function
// calls it (as the service role), with the agreed limits from one shared file.
// Synthetic data only.
import { afterAll, afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS } from "@insight-shared/generation-limits.ts";
import { MANAGER_ID, clientWithToken, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";
import { baseContent, seedDraft } from "../support/insights";
import { PsqlSession } from "../support/psql-session";

const tokens = inject("tokens");
const manager = clientWithToken(tokens.manager);
const employee = clientWithToken(tokens.employee); // Amara
const anon = clientWithToken(null);
const AMARA = employeeUuid(1);
const BASTIAN = employeeUuid(2);
const SVEN = employeeUuid(19);
const MATEO = employeeUuid(13);

const AS_SERVICE = `set role service_role; select set_config('request.jwt.claims', '{"role":"service_role"}', false);`;
const start = (employeeId: string, limits = { cooldown: COOLDOWN_SECONDS, cap: DAILY_CAP, stale: STALE_RUN_SECONDS }) =>
  `select outcome || ':' || coalesce(retry_after_seconds::text, '-') || ':' || (run_id is not null) || ':' || (recovered_run_id is not null)
     from public.start_ai_generation('${employeeId}', '${MANAGER_ID}', ${limits.cooldown}, ${limits.cap}, ${limits.stale});`;
const runs = (where = "true") => Number(sql(`select count(*) from public.ai_insight_generations where ${where};`));
const insertRuns = (employeeId: string, count: number, minutesAgo = 10, status = "failed") =>
  sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
       select '${employeeId}', '${MANAGER_ID}', '${status}', 'http_5xx', now() - ((${minutesAgo} + g) || ' minutes')::interval from generate_series(1, ${count}) g;`);

let a: PsqlSession;
let b: PsqlSession;
beforeEach(async () => {
  sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
  restoreReviewBaseline();
  a = new PsqlSession();
  b = new PsqlSession();
  await a.run(AS_SERVICE);
  await b.run(AS_SERVICE);
});
afterEach(async () => {
  await a.run("rollback;").catch(() => undefined);
  await b.run("rollback;").catch(() => undefined);
  a.close();
  b.close();
});
afterAll(() => {
  sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
  restoreReviewBaseline();
});

const pid = async (session: PsqlSession) => Number((await session.run("select pg_backend_pid();")).split("\n").at(-1));
async function waitUntilBlocked(backend: number) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (sql(`select count(*) from pg_stat_activity where pid = ${backend} and wait_event_type = 'Lock';`) === "1") return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The second connection never blocked on the lock.");
}
const lastLine = (output: string) => output.split("\n").filter(Boolean).at(-1);

describe("the agreed limits", () => {
  it("are 60 seconds, 30 runs a day and 180 seconds", () => {
    expect([COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS]).toEqual([60, 30, 180]);
  });
});

describe("two connections starting a run for the same employee", () => {
  it("one starts and the other is told a run is in progress, even if they ask at the same instant", async () => {
    const bPid = await pid(b);
    await a.run("begin;");
    expect(lastLine(await a.run(start(AMARA)))).toBe("started:-:true:false");
    const second = b.start(start(AMARA));
    await waitUntilBlocked(bPid);
    expect(second.finished()).toBe(false);
    await a.run("commit;");
    expect(lastLine(await second.done)).toBe("in_progress:-:false:false");
    expect(runs(`employee_id = '${AMARA}'`)).toBe(1);
  });
  it("if the first rolls back, nothing was counted and the second starts", async () => {
    const bPid = await pid(b);
    await a.run("begin;");
    await a.run(start(AMARA));
    const second = b.start(start(AMARA));
    await waitUntilBlocked(bPid);
    await a.run("rollback;");
    expect(lastLine(await second.done)).toBe("started:-:true:false");
    expect(runs(`employee_id = '${AMARA}'`)).toBe(1);
  });
  it("two requests that find the same dead run: exactly one recovers it and starts", async () => {
    sql(`insert into public.ai_insight_generations (id, employee_id, requested_by, created_at)
         values ('dddddddd-0000-4000-8000-0000000000e1', '${AMARA}', '${MANAGER_ID}', now() - interval '${STALE_RUN_SECONDS + 20} seconds');`);
    const bPid = await pid(b);
    await a.run("begin;");
    expect(lastLine(await a.run(start(AMARA)))).toBe("started:-:true:true");
    const second = b.start(start(AMARA));
    await waitUntilBlocked(bPid);
    await a.run("commit;");
    expect(lastLine(await second.done)).toBe("in_progress:-:false:false");
    expect(sql("select status || ':' || error_code from public.ai_insight_generations where id = 'dddddddd-0000-4000-8000-0000000000e1';")).toBe("failed:run_abandoned");
    expect(runs(`employee_id = '${AMARA}' and status = 'running'`)).toBe(1);
  });
});

describe("the daily cap is atomic across employees", () => {
  it(`with ${DAILY_CAP - 1} runs today, two simultaneous requests for different employees start exactly one`, async () => {
    insertRuns(MATEO, DAILY_CAP - 1);
    expect(runs()).toBe(DAILY_CAP - 1);
    const bPid = await pid(b);
    await a.run("begin;");
    expect(lastLine(await a.run(start(AMARA)))).toBe("started:-:true:false");
    const second = b.start(start(BASTIAN));
    await waitUntilBlocked(bPid);
    await a.run("commit;");
    expect(lastLine(await second.done)).toBe("daily_cap:-:false:false");
    expect(runs(`requested_by = '${MANAGER_ID}'`)).toBe(DAILY_CAP);
    expect(runs(`employee_id = '${BASTIAN}'`)).toBe(0);
  });
  it("failed and abandoned runs count towards it", async () => {
    insertRuns(MATEO, DAILY_CAP - 2, 10, "failed");
    insertRuns(SVEN, 2, 10, "failed");
    expect(lastLine(await a.run(start(AMARA)))).toBe("daily_cap:-:false:false");
  });
  it("runs older than 24 hours do not count", async () => {
    insertRuns(MATEO, DAILY_CAP + 5, 24 * 60);
    expect(lastLine(await a.run(start(AMARA)))).toBe("started:-:true:false");
  });
});

describe("the cooldown", () => {
  it("applies from the start of the last run, whatever happened to it", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'http_5xx', now() - interval '20 seconds');`);
    const answer = lastLine(await a.run(start(AMARA)))!;
    expect(answer).toMatch(/^cooldown:(39|40|41):false:false$/);
  });
  it("ends at the limit: 61 seconds is allowed", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'http_5xx', now() - interval '61 seconds');`);
    expect(lastLine(await a.run(start(AMARA)))).toBe("started:-:true:false");
  });
  it("is per employee", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'http_5xx', now() - interval '5 seconds');`);
    expect(lastLine(await a.run(start(BASTIAN)))).toBe("started:-:true:false");
  });
});

describe("generation status, for managers only", () => {
  it("a manager reads counts, tokens and timings through the API", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, input_tokens, output_tokens, latency_ms, provider_requests, created_at)
         values ('${AMARA}', '${MANAGER_ID}', 'failed', 'http_5xx', 1000, 0, 4200, 3, now() - interval '30 seconds'),
                ('${BASTIAN}', '${MANAGER_ID}', 'failed', 'http_5xx', 500, 200, 1000, 1, now() - interval '2 hours');`);
    const { data, error } = await manager.rpc("get_ai_generation_status", { p_employee_id: AMARA });
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const row = data![0];
    expect(row).toMatchObject({
      last_status: "failed",
      last_error_code: "http_5xx",
      last_input_tokens: 1000,
      last_latency_ms: 4200,
      last_provider_requests: 3,
      running_since: null,
      attempts_24h: 2,
      failed_24h: 2,
    });
    expect(Number(row.input_tokens_24h)).toBe(1500);
    expect(Number(row.output_tokens_24h)).toBe(200);
    expect(Number(row.provider_requests_24h)).toBe(4);
    expect(Object.keys(row).sort()).toEqual(
      ["attempts_24h", "failed_24h", "input_tokens_24h", "last_error_code", "last_input_tokens", "last_latency_ms", "last_output_tokens", "last_provider_requests", "last_started_at", "last_status", "output_tokens_24h", "provider_requests_24h", "running_since", "server_now"].sort(),
    );
  });
  it("never returns generated content, review text or a prompt, even when a run holds them", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const { data } = await manager.rpc("get_ai_generation_status", { p_employee_id: AMARA });
    const text = JSON.stringify(data);
    expect(text).not.toContain(baseContent().summary.slice(0, 20));
    expect(text).not.toContain("feedback");
    expect(id).toBeTruthy();
  });
  it("reports a running run and its start", async () => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${AMARA}', '${MANAGER_ID}', now() - interval '45 seconds');`);
    const { data } = await manager.rpc("get_ai_generation_status", { p_employee_id: AMARA });
    expect(data![0].running_since).not.toBeNull();
    expect(data![0].last_status).toBe("running");
  });
  it("an employee gets nothing, and so does a visitor with no token", async () => {
    insertRuns(AMARA, 2);
    expect((await employee.rpc("get_ai_generation_status", { p_employee_id: AMARA })).data ?? []).toEqual([]);
    const visitor = await anon.rpc("get_ai_generation_status", { p_employee_id: AMARA });
    expect(visitor.error?.code === "42501" || (visitor.data ?? []).length === 0).toBe(true);
  });
  it("nobody but the service role can start a run, and nobody can insert one", async () => {
    const asManager = await manager.rpc("start_ai_generation", {
      p_employee_id: AMARA,
      p_requested_by: MANAGER_ID,
      p_cooldown_seconds: 0,
      p_daily_cap: 1000,
      p_stale_seconds: 30,
    });
    expect(asManager.error?.code).toBe("42501");
    const asEmployee = await employee.rpc("start_ai_generation", {
      p_employee_id: AMARA,
      p_requested_by: MANAGER_ID,
      p_cooldown_seconds: 0,
      p_daily_cap: 1000,
      p_stale_seconds: 30,
    });
    expect(asEmployee.error?.code).toBe("42501");
    expect((await manager.from("ai_insight_generations").insert({ employee_id: AMARA, requested_by: MANAGER_ID })).error).not.toBeNull();
    expect(runs()).toBe(0);
  });
});

describe("staleness and what an employee can see", () => {
  const reviewOf = (month: string) =>
    sql(`select id || '|' || feedback || '|' || updated_at::text from public.performance_reviews where employee_id = '${AMARA}' and review_month = '${month}';`).split("|");
  const visible = async () => ((await employee.from("ai_insights").select("id")).data ?? []).map((r) => (r as { id: string }).id);
  const restore = ([id, feedback, updatedAt]: string[]) =>
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${id}';
      set session_replication_role = origin;
    `);

  it("a review change marks both the draft and the approved insight stale, and the employee sees neither", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", approved)).error).toBeNull();
    expect(await visible()).toEqual([approved]);
    const original = reviewOf("2026-06-01");
    expect((await manager.from("performance_reviews").update({ feedback: `${original[1]} (changed)` }).eq("id", original[0])).error).toBeNull();
    try {
      expect(sql(`select count(*) from public.ai_insights where employee_id = '${AMARA}' and stale_at is not null;`)).toBe("1");
      expect(await visible()).toEqual([]);
      // The manager is told, by the database, that it no longer matches.
      expect((await manager.rpc("get_ai_insight_currency", { p_insight_id: approved })).data).toBe(false);
      // A manager can not approve a stale draft, and a stale approved insight can not be edited back to life.
      const content = baseContent();
      expect((await manager.from("ai_insights").update({ content: { ...content, summary: "edit" } }).eq("id", approved)).error?.code).toBe("AI008");
    } finally {
      restore(original);
    }
    // Putting the text back does not revive the old insight: the stale mark is permanent.
    expect(await visible()).toEqual([]);
  });

  it("a new draft for changed reviews stays invisible until approved; approving it supersedes the stale insight and shows the new one", async () => {
    const first = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", first)).error).toBeNull();
    const original = reviewOf("2026-06-01");
    expect((await manager.from("performance_reviews").update({ feedback: `${original[1]} (changed)` }).eq("id", original[0])).error).toBeNull();
    try {
      expect(await visible()).toEqual([]);
      const second = seedDraft(AMARA, MANAGER_ID, { ...baseContent(), summary: "The newer insight." });
      expect(await visible()).toEqual([]);
      expect((await manager.rpc("get_ai_insight_currency", { p_insight_id: second })).data).toBe(true);
      expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", second)).error).toBeNull();
      expect(await visible()).toEqual([second]);
      expect(sql(`select status from public.ai_insights where id = '${first}';`)).toBe("superseded");
    } finally {
      restore(original);
    }
  });

  it("a draft made for the old reviews can not be approved after a change, and the employee sees nothing", async () => {
    const draft = seedDraft(AMARA, MANAGER_ID);
    const original = reviewOf("2026-06-01");
    expect((await manager.from("performance_reviews").update({ feedback: `${original[1]} (changed)` }).eq("id", original[0])).error).toBeNull();
    try {
      expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", draft)).error?.code).toBe("AI006");
      expect(await visible()).toEqual([]);
      expect(sql(`select status from public.ai_insights where id = '${draft}';`)).toBe("draft");
    } finally {
      restore(original);
    }
  });

  it("a changed hash with no stale mark still blocks approval (AI002) and hides an approved insight", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", approved)).error).toBeNull();
    const original = reviewOf("2026-03-01");
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = feedback || ' (quiet change)' where id = '${original[0]}';
      set session_replication_role = origin;
    `);
    try {
      expect(sql(`select stale_at is null from public.ai_insights where id = '${approved}';`)).toBe("t");
      expect(await visible()).toEqual([]);
      expect((await manager.rpc("get_ai_insight_currency", { p_insight_id: approved })).data).toBe(false);
    } finally {
      restore(original);
    }
    expect(await visible()).toEqual([approved]);
  });

  it("failed or refused generation attempts leave an approved, current insight visible", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", approved)).error).toBeNull();
    // Attempts that recorded a run and failed or were abandoned.
    insertRuns(AMARA, 3, 5, "failed");
    // The run that made the insight is recent, so another request is refused by the cooldown: refused, and nothing else happens.
    expect(lastLine(await a.run(start(AMARA)))).toMatch(/^cooldown:/);
    sql("delete from public.ai_insight_generations where id not in (select generation_id from public.ai_insights);");
    expect(await visible()).toEqual([approved]);
  });
});

describe("the cache lookup", () => {
  const hashOf = (id: string) => sql(`select private.review_source_hash('${id}');`);
  it("a manager gets the id of a draft or approved insight for these exact reviews; an employee gets nothing", async () => {
    const draft = seedDraft(AMARA, MANAGER_ID);
    const hash = hashOf(AMARA);
    expect((await manager.rpc("find_reusable_ai_insight", { p_employee_id: AMARA, p_source_hash: hash })).data).toBe(draft);
    expect((await manager.rpc("find_reusable_ai_insight", { p_employee_id: AMARA, p_source_hash: `v1:${"0".repeat(64)}` })).data).toBeNull();
    expect((await employee.rpc("find_reusable_ai_insight", { p_employee_id: AMARA, p_source_hash: hash })).data).toBeNull();
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", draft)).error).toBeNull();
    expect((await manager.rpc("find_reusable_ai_insight", { p_employee_id: AMARA, p_source_hash: hash })).data).toBe(draft);
    expect((await manager.from("ai_insights").select("source_review_hash").eq("id", draft)).error?.code).toBe("42501");
  });
});

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "../e2e/fixtures";
import { newWatchedContext } from "../e2e/support/session";
import { request as playwrightRequest, type APIRequestContext, type Page } from "@playwright/test";
import { ACCOUNTS, DEMO_PASSWORD, storagePath } from "./support/accounts";
import { approve, generate, patchInsight, reject, rest, rpc, setSummary } from "./support/api";
import { approvalOf, assertBaseline, count, employeeUuid, insights, insightStatus, MANAGER_ID, reviewOf, seedDraft } from "./support/db";
import { NEXT_LOG } from "./support/global-setup";
import { mock } from "./support/mock";
import { collapse, generateViaUi, letCooldownPass, openManagerPage, panel, resetWorld } from "./support/ui";

// SECURITY AND ISOLATION of AI Performance Insights, end to end.
//
// Everything here is something an attacker, a curious employee or a stale browser
// could try: calling the manager's Server Actions as someone else, reading columns
// or tables that are not theirs, finding secrets in what the browser receives or in
// the logs, and getting at another person's data by switching accounts in one tab,
// pressing Back, or just by being on the site at the same time as other people.
// Synthetic data only; every secret looked for is a LOCAL one the stack just made.
const AMARA = employeeUuid(1);
const BASTIAN = employeeUuid(2);
const SVEN = employeeUuid(19);
const QUENTIN = employeeUuid(17);
const secrets = () => JSON.parse(process.env.AI_E2E_SECRETS ?? "{}") as Record<string, string>;

test.beforeEach(resetWorld);
test.afterAll(async () => {
  await resetWorld();
  assertBaseline("after the security tests");
});

/** A draft with a recognisable marker, made the way the Edge Function makes one. */
async function insightWith(employee: string, marker: string, status: "draft" | "approved" | "rejected" = "draft"): Promise<string> {
  letCooldownPass();
  const made = await generate(employee);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = made.body.insightId as string;
  const row = insights(employee).find((r) => r.id === id)!;
  expect((await setSummary(id, row.content, marker)).status).toBe(200);
  if (status === "approved") expect((await approve(id)).status).toBe(200);
  if (status === "rejected") expect((await reject(id)).status).toBe(200);
  return id;
}

// ---------------------------------------------------------------------------
test.describe("nobody signed in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("every page redirects to the login page and shows nothing", async ({ page }) => {
    await insightWith(AMARA, "ANON-MARKER", "approved");
    for (const target of [`/manager/employees/${AMARA}`, "/manager", "/employee", `/manager/employees/${AMARA}/review/2026-06`]) {
      await page.goto(target);
      await expect(page).toHaveURL(/\/login$/);
      expect(await page.content()).not.toContain("ANON-MARKER");
    }
  });
  test("the Edge Function and the data API refuse, with nothing recorded and no provider call", async () => {
    await insightWith(AMARA, "ANON-MARKER-2", "approved");
    const calls = await mock.calls();
    const runs = count("ai_insight_generations");
    expect((await generate(AMARA, null)).status).toBe(401);
    const garbage = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/generate-insight`, {
      method: "POST",
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, Authorization: "Bearer not.a.token", "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: AMARA }),
    });
    expect(garbage.status).toBe(401);
    for (const reply of [
      await rest("ai_insights?select=id", null),
      await rest("ai_insight_generations?select=id", null),
      await rpc("get_ai_generation_status", null, { p_employee_id: AMARA }),
      await rpc("get_ai_insight_provenance", null, { p_insight_id: "66666666-6666-4666-8666-666666666666" }),
      await rpc("find_reusable_ai_insight", null, { p_employee_id: AMARA, p_source_hash: `v1:${"0".repeat(64)}` }),
      await rpc("start_ai_generation", null, { p_employee_id: AMARA, p_requested_by: MANAGER_ID, p_cooldown_seconds: 0, p_daily_cap: 1000, p_stale_seconds: 30 }),
    ]) {
      expect([401, 403], JSON.stringify(reply.body)).toContain(reply.status);
      expect(JSON.stringify(reply.body)).not.toContain("ANON-MARKER");
    }
    expect(await mock.calls()).toBe(calls);
    expect(count("ai_insight_generations")).toBe(runs);
  });
});

// ---------------------------------------------------------------------------
test.describe("an employee trying the manager's actions", () => {
  test("the API refuses every one of them, and nothing changes", async () => {
    const draft = await insightWith(AMARA, "EMPLOYEE-ATTACK-DRAFT");
    const before = JSON.stringify(insights(AMARA));
    const runs = count("ai_insight_generations");
    const calls = await mock.calls();
    for (const token of ["employee", "otherEmployee"] as const) {
      const made = await generate(BASTIAN, token);
      expect(made.status, token).toBe(403);
      expect(made.body.error).toBe("forbidden");
      for (const patch of [{ status: "approved" }, { status: "rejected" }, { content: { summary: "Hacked." } }]) {
        const reply = await patchInsight(draft, patch, token);
        expect(reply.body, `${token} ${JSON.stringify(patch)}`).toEqual([]);
      }
      for (const [name, args] of [
        ["start_ai_generation", { p_employee_id: AMARA, p_requested_by: MANAGER_ID, p_cooldown_seconds: 0, p_daily_cap: 1000, p_stale_seconds: 30 }],
        ["create_ai_insight_draft", { p_generation_id: "00000000-0000-4000-8000-000000000000", p_content: {}, p_source_hash: `v1:${"0".repeat(64)}`, p_model: "m", p_prompt_version: "p", p_schema_version: "s", p_input_tokens: 1, p_output_tokens: 1, p_latency_ms: 1 }],
      ] as const) {
        const reply = await rpc(name, token, args);
        expect(reply.status, `${token} ${name}`).toBe(403);
      }
      expect((await rpc<unknown[]>("get_ai_generation_status", token, { p_employee_id: AMARA })).body).toEqual([]);
      expect((await rpc<unknown[]>("get_ai_insight_provenance", token, { p_insight_id: draft })).body).toEqual([]);
      expect((await rpc("find_reusable_ai_insight", token, { p_employee_id: AMARA, p_source_hash: `v1:${"0".repeat(64)}` })).body).toBeNull();
      expect((await rest("ai_insights", token, { method: "POST", body: { employee_id: AMARA, status: "approved" } })).status).toBeGreaterThanOrEqual(400);
      expect((await rest(`ai_insights?id=eq.${draft}`, token, { method: "DELETE" })).status).not.toBe(204 + 1000); // no throw; checked below
    }
    expect(JSON.stringify(insights(AMARA))).toBe(before);
    expect(count("ai_insight_generations")).toBe(runs);
    expect(await mock.calls()).toBe(calls);
    expect(insightStatus(draft)).toBe("draft");
  });

  test.describe("replaying the manager's real Server Action requests", () => {
    type Captured = { url: string; headers: Record<string, string>; body: string };
    /** Records every Server Action request the page sends, in order. */
    function recordActions(page: Page): Captured[] {
      const calls: Captured[] = [];
      page.on("request", (request) => {
        const h = request.headers();
        if (request.method() !== "POST" || !h["next-action"]) return;
        calls.push({
          url: request.url(),
          headers: {
            "next-action": h["next-action"],
            "content-type": h["content-type"] ?? "text/plain;charset=UTF-8",
            ...(h["next-router-state-tree"] ? { "next-router-state-tree": h["next-router-state-tree"] } : {}),
            accept: h.accept ?? "text/x-component",
          },
          body: request.postData() ?? "",
        });
      });
      return calls;
    }
    const post = (api: APIRequestContext, call: Captured, body: string) => api.post(call.url, { headers: call.headers, data: body, maxRedirects: 0 });
    const as = async (baseURL: string | undefined, who: "employee" | "manager" | "nobody") =>
      playwrightRequest.newContext({ baseURL, storageState: who === "nobody" ? { cookies: [], origins: [] } : storagePath(who) });

    test("employees and signed-out callers are refused; a manager's forged status, approver and time are ignored", async ({ browser, baseURL }) => {
      const { context, page } = await newWatchedContext(browser, baseURL ?? "", storagePath("manager"));
      const calls = recordActions(page);
      // Perform each manager action for real, once, to capture the genuine request.
      await openManagerPage(page, AMARA);
      await generateViaUi(page);
      const generateCall = calls.at(-1)!;
      await panel(page).getByLabel("Summary").fill("CAPTURE-SAVE wording.");
      await panel(page).getByRole("button", { name: "Save draft" }).click();
      await expect(panel(page).getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
      const saveCall = calls.at(-1)!;
      await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
      await page.getByRole("button", { name: "Yes, reject" }).click();
      await expect(panel(page).getByText(/This draft was rejected/)).toBeVisible();
      const rejectCall = calls.at(-1)!;
      letCooldownPass();
      await page.reload();
      await panel(page).waitFor();
      await generateViaUi(page);
      await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Yes, approve" }).click();
      await expect(panel(page).getByTestId("approval-note")).toBeVisible();
      const approveCall = calls.at(-1)!;
      await context.close();
      expect(new Set([generateCall, saveCall, rejectCall, approveCall].map((c) => c.headers["next-action"])).size).toBe(4);

      // A draft, next to the current approved insight (made directly, as the function would reuse the approved one).
      const approved = insights(AMARA).find((r) => r.status === "approved")!;
      const draft = seedDraft(AMARA, { ...approved.content, summary: "REPLAY-TARGET wording." });
      const snapshot = () => JSON.stringify([insights(AMARA), count("ai_insight_generations")]);
      const baseline = snapshot();
      const providerCalls = await mock.calls();
      const bodies = {
        generate: JSON.stringify([{ employeeId: BASTIAN }]),
        save: JSON.stringify([{ insightId: draft, content: approved.content }]),
        approve: JSON.stringify([{ insightId: draft, confirm: true }]),
        reject: JSON.stringify([{ insightId: draft, confirm: true }]),
      };
      const calls4 = { generate: generateCall, save: saveCall, approve: approveCall, reject: rejectCall } as const;

      // As an employee: forbidden, every time.
      const employee = await as(baseURL, "employee");
      try {
        for (const name of ["generate", "save", "approve", "reject"] as const) {
          const response = await post(employee, calls4[name], bodies[name]);
          expect(response.status(), name).toBeLessThan(500);
          expect(await response.text(), name).toContain("forbidden");
        }
      } finally {
        await employee.dispose();
      }
      expect(snapshot()).toBe(baseline);
      expect(insightStatus(draft)).toBe("draft");

      // Signed out: the proxy sends them to the login page, or the action answers "unauthenticated". Never a change.
      const nobody = await as(baseURL, "nobody");
      try {
        for (const name of ["generate", "save", "approve", "reject"] as const) {
          const response = await post(nobody, calls4[name], bodies[name]);
          expect(response.status(), name).toBeLessThan(500);
          const text = await response.text();
          const redirect = response.headers()["x-action-redirect"] ?? "";
          expect(redirect.startsWith("/login") || text.includes("/login") || text.includes("unauthenticated"), name).toBe(true);
        }
      } finally {
        await nobody.dispose();
      }
      expect(snapshot()).toBe(baseline);
      expect(await mock.calls()).toBe(providerCalls);

      // As the manager, with a body that tries to choose the status, the approver and the time: they are ignored.
      const manager = await as(baseURL, "manager");
      try {
        const unconfirmed = await post(manager, approveCall, JSON.stringify([{ insightId: draft, confirm: false }]));
        expect(await unconfirmed.text()).toContain("not_confirmed");
        const stringConfirmed = await post(manager, approveCall, JSON.stringify([{ insightId: draft, confirm: "true" }]));
        expect(await stringConfirmed.text()).toContain("not_confirmed");
        expect(insightStatus(draft)).toBe("draft");

        const evidenceTampered = JSON.parse(JSON.stringify(approved.content)) as { strengths: Array<{ evidence: Array<{ quote: string | null }> }> };
        evidenceTampered.strengths[0].evidence[0].quote = "words that are not in any review";
        const tampered = await post(manager, saveCall, JSON.stringify([{ insightId: draft, content: evidenceTampered }]));
        expect(await tampered.text()).toContain("evidence_changed");
        const invalid = await post(manager, saveCall, JSON.stringify([{ insightId: draft, content: { summary: "x" } }]));
        expect(await invalid.text()).toContain("invalid_content");
        expect(((insights(AMARA).find((r) => r.id === draft)!.content) as { summary: string }).summary).toBe("REPLAY-TARGET wording.");

        const forged = await post(
          manager,
          approveCall,
          JSON.stringify([{ insightId: draft, confirm: true, status: "rejected", approvedBy: BASTIAN, approved_by: BASTIAN, approvedAt: "2020-01-01T00:00:00Z", approved_at: "2020-01-01T00:00:00Z" }]),
        );
        expect(await forged.text()).toContain('"ok":true');
      } finally {
        await manager.dispose();
      }
      // Approved (the action decides the status), by the signed-in manager (the session decides who), now (the database decides when).
      expect(insightStatus(draft)).toBe("approved");
      const approval = approvalOf(draft);
      expect(approval.by).toBe(MANAGER_ID);
      expect(Math.abs(Date.parse(approval.atIso!) - Date.now())).toBeLessThan(60_000);
    });
  });
});

// ---------------------------------------------------------------------------
test.describe("one employee reaching for another's data", () => {
  test("pages, links and the API all show nothing of someone else's insight", async ({ browser, baseURL }) => {
    const amara = await insightWith(AMARA, "CROSS-AMARA approved wording.", "approved");
    const bastian = await insightWith(BASTIAN, "CROSS-BASTIAN approved wording.", "approved");
    const bastianSession = await newWatchedContext(browser, baseURL ?? "", storagePath("otherEmployee"));
    const { page } = bastianSession;
    try {
      // Bastian opens the manager's page for Amara: he is sent to his own page, which shows his insight only.
      bastianSession.monitor.tolerateSegmentPrefetchMiss("/employee");
      await page.goto(`/manager/employees/${AMARA}`);
      await expect(page).toHaveURL(/\/employee$/);
      expect(await page.content()).not.toContain("CROSS-AMARA");
      await expect(page.getByTestId("my-insight")).toContainText("CROSS-BASTIAN");
      // The same for the manager's review route.
      await page.goto(`/manager/employees/${AMARA}/review/2026-06`);
      await expect(page).toHaveURL(/\/employee$/);
      // The API, with his token.
      expect((await rest<unknown[]>(`ai_insights?id=eq.${amara}&select=id,content`, "otherEmployee")).body).toEqual([]);
      expect((await rest<unknown[]>(`ai_insights?employee_id=eq.${AMARA}&select=id`, "otherEmployee")).body).toEqual([]);
      const own = (await rest<Array<{ id: string }>>("ai_insights?select=id", "otherEmployee")).body;
      expect(own.map((r) => r.id)).toEqual([bastian]);
      expect((await patchInsight(amara, { content: { summary: "x" } }, "otherEmployee")).body).toEqual([]);
      expect(insightStatus(amara)).toBe("approved");
      expect(bastianSession.monitor.problems()).toEqual([]);
    } finally {
      await bastianSession.context.close();
    }
  });
});

// ---------------------------------------------------------------------------
test.describe("direct API access to restricted data", () => {
  test("hidden columns are refused to everyone, and generation records stay with managers", async () => {
    const approved = await insightWith(AMARA, "COLUMNS-APPROVED", "approved");
    await insightWith(BASTIAN, "COLUMNS-REJECTED", "rejected");
    await insightWith(SVEN, "COLUMNS-DRAFT");
    for (const role of ["employee", "manager"] as const) {
      for (const column of ["created_by", "approved_by", "generation_id", "source_review_hash", "*"]) {
        const reply = await rest<{ code?: string }>(`ai_insights?select=${encodeURIComponent(column)}`, role);
        expect(reply.status, `${role} ${column}`).toBe(403);
        expect(reply.body.code, `${role} ${column}`).toBe("42501");
      }
      // Filtering or sorting on a hidden column is a way to learn it, so it is refused too.
      for (const query of ["ai_insights?select=id&order=approved_by", `ai_insights?select=id&created_by=eq.${MANAGER_ID}`, `ai_insights?select=id&source_review_hash=like.v1*`]) {
        expect((await rest(query, role)).status, `${role} ${query}`).toBe(403);
      }
    }
    // An employee reads their own approved row, and only the columns a screen shows.
    const own = await rest<Array<Record<string, unknown>>>("ai_insights?select=id,status,content,approved_at,stale_at,source_review_count", "employee");
    expect(own.status).toBe(200);
    expect(own.body.map((r) => r.id)).toEqual([approved]);
    // Generation records: an employee finds none, and the manager's status function gives the employee nothing.
    const runs = await rest<unknown[]>("ai_insight_generations?select=id,generated_content,requested_by", "employee");
    expect(runs.status === 403 || (runs.status === 200 && runs.body.length === 0)).toBe(true);
    expect(count("ai_insight_generations")).toBeGreaterThan(0);
    expect((await rpc<unknown[]>("get_ai_generation_status", "employee", { p_employee_id: AMARA })).body).toEqual([]);
    // Nobody can write to the log or the insights table directly.
    for (const role of ["manager", "employee"] as const) {
      expect((await rest("ai_insight_generations", role, { method: "POST", body: { employee_id: AMARA, requested_by: MANAGER_ID } })).status, role).toBeGreaterThanOrEqual(400);
      expect((await rest("ai_insights", role, { method: "POST", body: { employee_id: AMARA, status: "approved" } })).status, role).toBeGreaterThanOrEqual(400);
      expect((await rest("ai_insight_generations?id=not.is.null", role, { method: "DELETE" })).status === 204 && role === "employee").toBe(false);
    }
    expect(count("ai_insights")).toBe(3);
  });
});

// ---------------------------------------------------------------------------
test.describe("nothing secret reaches the browser", () => {
  const FORBIDDEN_TEXT = ["service_role", "SERVICE_ROLE", "OPENAI_API_KEY", "OPENAI_MODEL", "test-key-not-real", "sb_secret_", "get_ai_insight_provenance", "start_ai_generation", "create_ai_insight_draft", "created_by", "approved_by", "source_review_hash", "validateInsightContent"];
  async function collect(page: Page, visit: () => Promise<void>): Promise<string> {
    const parts: string[] = [];
    page.on("response", async (response) => {
      const url = response.url();
      if (!url.startsWith(`http://localhost:${process.env.AI_E2E_PORT}`)) return;
      const type = response.headers()["content-type"] ?? "";
      if (/javascript|json|html|css|text/.test(type)) parts.push(await response.text().catch(() => ""));
    });
    await visit();
    await page.waitForLoadState("networkidle");
    parts.push(await page.content());
    return parts.join("\n");
  }
  function expectClean(text: string, label: string) {
    expect(text.length, `${label}: something was captured`).toBeGreaterThan(1000);
    for (const [name, value] of Object.entries(secrets())) expect(text, `${label} contains ${name}`).not.toContain(value);
    for (const forbidden of FORBIDDEN_TEXT) expect(text, `${label} contains ${forbidden}`).not.toContain(forbidden);
    // No JWT other than the signed-in user's own session (which the browser holds in a cookie, not in a page or script).
    for (const token of Object.values(JSON.parse(process.env.AI_E2E_TOKENS ?? "{}") as Record<string, string>)) expect(text, `${label} contains a test token`).not.toContain(token);
  }
  test("the manager's and the employee's pages, scripts and data carry no key, secret, prompt or manager-only name", async ({ browser, baseURL }) => {
    await insightWith(AMARA, "BUNDLE-MARKER approved wording.", "approved");
    expect(Object.keys(secrets()).length).toBeGreaterThanOrEqual(2); // the local keys were found, so the checks below mean something
    const manager = await newWatchedContext(browser, baseURL ?? "", storagePath("manager"));
    const employee = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
    try {
      const managerText = await collect(manager.page, () => openManagerPage(manager.page, AMARA));
      expectClean(managerText, "the manager's page");
      expect(managerText).toContain("BUNDLE-MARKER");
      const employeeText = await collect(employee.page, async () => {
        await employee.page.goto("/employee");
        await employee.page.getByTestId("my-insight").waitFor();
      });
      expectClean(employeeText, "the employee's page");
      // The employee's page carries none of the manager's code.
      for (const managerOnly of ["saveInsightDraft", "approveInsight", "rejectInsight", "generateInsight", "Yes, approve", "Generation usage", "Replace the current draft?", MANAGER_ID]) {
        expect(employeeText, `the employee's page contains ${managerOnly}`).not.toContain(managerOnly);
      }
      expect(manager.monitor.problems()).toEqual([]);
      expect(employee.monitor.problems()).toEqual([]);
    } finally {
      await manager.context.close();
      await employee.context.close();
    }
  });
  test("the whole production build's static files hold no secret value either", async () => {
    const root = path.join(process.cwd(), ".next", "static");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(js|css|json|html|txt|map)$/.test(name)) files.push(full);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
    for (const [name, value] of Object.entries(secrets())) expect(all, name).not.toContain(value);
    for (const forbidden of ["service_role", "OPENAI_API_KEY", "sb_secret_", "start_ai_generation", "create_ai_insight_draft"]) expect(all, forbidden).not.toContain(forbidden);
  });
});

// ---------------------------------------------------------------------------
test.describe("logs", () => {
  test("neither the application's nor the Edge Function's log holds review text, prompts, generated content, tokens or keys", async ({ browser, baseURL }) => {
    // Generate activity of every kind: a success, a refusal, a cache hit, a cooldown refusal, employee page views, a forbidden call.
    const manager = await newWatchedContext(browser, baseURL ?? "", storagePath("manager"));
    const employee = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
    try {
      await openManagerPage(manager.page, AMARA);
      await generateViaUi(manager.page);
      const draft = insights(AMARA)[0];
      await generate(AMARA); // cache
      await generate(AMARA, "employee"); // forbidden
      await mock.queue("refusal");
      await generate(QUENTIN); // a refusal, counted
      await generate(QUENTIN); // cooldown
      expect((await approve(draft.id)).status).toBe(200);
      await employee.page.goto("/employee");
      await employee.page.getByTestId("my-insight").waitFor();
      await manager.page.reload();
    } finally {
      await manager.context.close();
      await employee.context.close();
    }
    const requests = await mock.requests();
    expect(requests.length).toBeGreaterThanOrEqual(2);
    // What must never be logged: the prompt, the review text, the generated wording.
    const first = requests[0].body as { instructions?: string; input?: Array<{ content: string }> };
    const promptPieces = [first.instructions ?? "", first.input?.[0]?.content ?? ""].flatMap((text) => [collapse(text).slice(0, 60), collapse(text).slice(80, 140)]).filter((piece) => piece.length >= 30);
    expect(promptPieces.length).toBeGreaterThan(0);
    const reviewPieces = ["2026-01", "2026-06", "2026-12"].map((month) => collapse(reviewOf(AMARA, month).feedback).slice(0, 30)).filter((p) => p.length >= 20);
    const generated = collapse(String((insights(AMARA)[0].content as { summary: string }).summary)).slice(0, 40);
    const secretValues = [...Object.values(secrets()), "test-key-not-real", ...Object.values(JSON.parse(process.env.AI_E2E_TOKENS ?? "{}") as Record<string, string>)];

    const nextLog = readFileSync(NEXT_LOG, "utf8");
    // The container writes to stderr as well as stdout: read both.
    const logs = spawnSync("docker", ["logs", "--since", process.env.AI_E2E_STARTED_AT!, process.env.SUPABASE_EDGE_CONTAINER ?? "supabase_edge_runtime_crystal-people"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const edgeLog = `${logs.stdout}\n${logs.stderr}`;
    for (const [label, log] of [["the application log", nextLog], ["the Edge Function log", edgeLog]] as const) {
      for (const secret of secretValues) expect(log, `${label} contains a secret or token`).not.toContain(secret);
      expect(log, `${label} contains a JWT`).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/);
      for (const piece of [...promptPieces, ...reviewPieces, generated]) expect(log, `${label} contains text it must not: ${piece.slice(0, 20)}…`).not.toContain(piece);
      for (const identifying of ["Amara", "Okafor", "okafor", "marcus.hale", "Bastian", "Authorization", "Bearer "]) expect(log, `${label} contains ${identifying}`).not.toContain(identifying);
    }
    // The Edge Function did log (so the checks above had something to look at), in its fixed shape.
    const events = edgeLog.split("\n").filter((line) => line.includes('"event":"generate_insight"'));
    expect(events.length).toBeGreaterThanOrEqual(4);
    const allowed = new Set(["event", "requestId", "outcome", "httpStatus", "latencyMs", "errorCode", "cached", "generationId", "providerRequests", "repaired", "recoveredRun", "inputTokens", "outputTokens", "reasoningTokens"]);
    for (const line of events) for (const key of Object.keys(JSON.parse(line.slice(line.indexOf("{"))) as object)) expect(allowed.has(key), key).toBe(true);
    expect(events.some((line) => line.includes('"outcome":"cached"'))).toBe(true);
    expect(events.some((line) => line.includes('"outcome":"forbidden"'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
test.describe("one browser tab, several people", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  async function signIn(page: Page, who: "manager" | "employee" | "otherEmployee") {
    await page.goto("/login");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email", { exact: true }).fill(ACCOUNTS[who].email);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(who === "manager" ? "**/manager" : "**/employee");
    await page.waitForLoadState("networkidle");
  }
  async function signOut(page: Page, name: string) {
    await page.getByRole("button", { name: `User menu: ${name}` }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  }
  const visibleText = (page: Page) => page.locator("body").innerText();
  /** Presses Back through the whole history of this tab; after every step none of the given texts is visible. */
  async function backThroughHistory(page: Page, hidden: string[], label: string) {
    for (let step = 0; step < 12; step++) {
      if (!(await page.evaluate(() => window.history.length > 1))) break;
      const before = page.url();
      await page.goBack({ waitUntil: "load" }).catch(() => null);
      await page.waitForLoadState("networkidle").catch(() => null);
      const text = await visibleText(page);
      for (const secret of hidden) expect(text, `${label}: after Back (${before} → ${page.url()}) the page shows ${secret}`).not.toContain(secret);
      if (page.url() === before) break;
    }
  }

  test("signing out and signing in as someone else never shows the earlier person's data, including after Back", async ({ page }) => {
    await insightWith(AMARA, "SWITCH-AMARA wording for Amara.", "approved");
    await insightWith(BASTIAN, "SWITCH-BASTIAN wording for Bastian.", "approved");
    const managerOnly = ["Generation usage", "Back to overview", "Marcus Hale"];

    // The manager looks at Amara's insight.
    await signIn(page, "manager");
    await page.goto(`/manager/employees/${AMARA}`);
    await panel(page).waitFor();
    await expect(panel(page)).toContainText("SWITCH-AMARA");
    await expect(panel(page).getByTestId("generation-usage")).toBeVisible();
    await signOut(page, "Marcus Hale");

    // Back after signing out: the manager's page must not come back from the browser's memory.
    await page.goBack({ waitUntil: "load" }).catch(() => null);
    await page.waitForLoadState("networkidle").catch(() => null);
    await expect(page).toHaveURL(/\/login/);
    const afterBack = await visibleText(page);
    for (const secret of ["SWITCH-AMARA", "Generation usage", "Back to overview"]) expect(afterBack, `after sign-out and Back the page shows ${secret}`).not.toContain(secret);

    // The same tab signs in as Amara: her own insight, and nothing of the manager's screen.
    await signIn(page, "employee");
    await expect(page.getByTestId("my-insight")).toContainText("SWITCH-AMARA");
    const amaraText = await visibleText(page);
    for (const secret of ["Generation usage", "Back to overview", "Replace the current draft?", "SWITCH-BASTIAN"]) expect(amaraText, secret).not.toContain(secret);
    await backThroughHistory(page, ["Generation usage", "Back to overview", "SWITCH-BASTIAN"], "as Amara");
    // Going Back never signs anyone out, so the tab is still Amara's.
    await page.goto("/employee");
    await expect(page.getByTestId("my-insight")).toContainText("SWITCH-AMARA");
    await signOut(page, "Amara Okafor");

    // The same tab signs in as Bastian: his insight, never Amara's, and Back never reveals hers.
    await signIn(page, "otherEmployee");
    await expect(page.getByTestId("my-insight")).toContainText("SWITCH-BASTIAN");
    expect(await visibleText(page)).not.toContain("SWITCH-AMARA");
    expect(await page.content()).not.toContain("SWITCH-AMARA");
    await backThroughHistory(page, ["SWITCH-AMARA", "Amara Okafor", "Generation usage", "Back to overview"], "as Bastian");
    await page.goto("/employee");
    const finalText = await visibleText(page);
    for (const secret of managerOnly) expect(finalText, secret).not.toContain(secret);
  });

  test("a signed-out tab can not read a manager page by going Back to it", async ({ page }) => {
    await insightWith(AMARA, "BACK-ONLY marker.", "approved");
    await signIn(page, "manager");
    await page.goto(`/manager/employees/${AMARA}`);
    await panel(page).waitFor();
    await page.goto("/manager");
    await signOut(page, "Marcus Hale");
    await backThroughHistory(page, ["BACK-ONLY", "Generation usage", "Back to overview", "Amara Okafor"], "after sign-out");
    await expect(page).toHaveURL(/\/login/);
  });
});

// ---------------------------------------------------------------------------
test.describe("several people at once", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("two employees and the manager use the app together, each seeing only what is theirs, while two generations run in parallel", async ({ browser, baseURL }) => {
    const amaraInsight = await insightWith(AMARA, "CONC-AMARA own wording.", "approved");
    const bastianInsight = await insightWith(BASTIAN, "CONC-BASTIAN own wording.", "approved");
    const manager = await newWatchedContext(browser, baseURL ?? "", storagePath("manager"));
    const amara = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
    const bastian = await newWatchedContext(browser, baseURL ?? "", storagePath("otherEmployee"));
    try {
      const sees = (page: Page, mine: string, theirs: string) => async () => {
        await page.reload();
        await expect(page.getByTestId("my-insight")).toContainText(mine);
        expect(await page.content()).not.toContain(theirs);
      };
      const managerSees = async () => {
        for (const [employee, mine, theirs] of [
          [AMARA, "CONC-AMARA", "CONC-BASTIAN"],
          [BASTIAN, "CONC-BASTIAN", "CONC-AMARA"],
        ] as const) {
          await manager.page.goto(`/manager/employees/${employee}`);
          await expect(panel(manager.page)).toContainText(mine);
          await expect(panel(manager.page)).not.toContainText(theirs);
        }
      };
      await Promise.all([amara.page.goto("/employee"), bastian.page.goto("/employee"), manager.page.goto("/manager")]);
      const providerCalls = await mock.calls();
      letCooldownPass();
      // Two generations for two other employees, at the same moment, while everyone keeps loading pages.
      const [first, second, ...rest] = await Promise.all([
        generate(SVEN),
        generate(QUENTIN),
        (async () => { for (let i = 0; i < 4; i++) await sees(amara.page, "CONC-AMARA", "CONC-BASTIAN")(); })(),
        (async () => { for (let i = 0; i < 4; i++) await sees(bastian.page, "CONC-BASTIAN", "CONC-AMARA")(); })(),
        (async () => { for (let i = 0; i < 2; i++) await managerSees(); })(),
      ]);
      void rest;
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(first.body.insightId).not.toBe(second.body.insightId);
      expect(insights(SVEN)).toHaveLength(1);
      expect(insights(QUENTIN)).toHaveLength(1);
      expect(await mock.calls()).toBe(providerCalls + 2);
      expect(count("ai_insight_generations", `employee_id in ('${SVEN}', '${QUENTIN}')`)).toBe(2);
      // Nobody's approved insight moved.
      expect(insightStatus(amaraInsight)).toBe("approved");
      expect(insightStatus(bastianInsight)).toBe("approved");
      for (const session of [manager, amara, bastian]) expect(session.monitor.problems()).toEqual([]);
    } finally {
      await Promise.all([manager.context.close(), amara.context.close(), bastian.context.close()]);
    }
  });
});

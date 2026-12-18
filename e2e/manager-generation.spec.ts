import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { employeeId, storageStatePath } from "./support/accounts";
import { MANAGER_ID_FOR_SQL, restoreReviewBaseline, sql } from "./support/db";

// The manager's side of staleness, regeneration and cost controls on
// /manager/employees/[id], end to end in a real browser. Synthetic data only.
//
// Generation itself (the Edge Function and a model) is covered by
// tests/functions with a mocked OpenAI. These tests do not need the function:
// they put the database in each state (a stale draft, a run in flight, a failed
// run, the daily cap) and check what the manager is told and allowed to do.
// Everything they create is removed after each test.
const AMARA = employeeId("emp-001");
const PAGE = `/manager/employees/${AMARA}`;

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("manager") });

const clear = () => sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
test.beforeEach(clear);
test.afterAll(() => {
  clear();
  restoreReviewBaseline();
});

function seedDraft(summary: string): string {
  const reviews = sql(`select review_month, feedback from public.performance_reviews where employee_id = '${AMARA}' order by review_month limit 3;`).split("\n");
  const [m1, f1] = reviews[0].split("|");
  const [, f2] = reviews[1].split("|");
  const first = (text: string) => text.replace(/\s+/g, " ").trim().split(/(?<=\.)\s/)[0];
  const ref = (month: string, feedback: string) => ({ month: month.slice(0, 7), field: "feedback", quote: first(feedback) });
  const content = {
    summary,
    strengths: [
      { title: "Steady start", detail: "The year began steadily.", evidence: [ref(m1, f1)] },
      { title: "Good teamwork", detail: "Colleagues were supported.", evidence: [{ month: "2026-02", field: "teamwork", quote: null }] },
    ],
    improvementAreas: [{ title: "Planning", detail: "Plan work earlier.", evidence: [ref("2026-02-01", f2)] }],
    nextMonthGoals: [
      { goal: "Share a short plan each week.", rationale: "It makes priorities clear.", successMeasure: "A plan is shared every week.", evidence: [ref(m1, f1)] },
      { goal: "Check commitments early.", rationale: "It avoids late changes.", successMeasure: "No late changes are raised.", evidence: [{ month: "2026-03", field: "attendance", quote: null }] },
    ],
  };
  const json = JSON.stringify(content).replaceAll("$json$", "");
  const out = sql(`
    select private.hash_review_source(private.review_source_canonical('${AMARA}')) as h \\gset
    insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${AMARA}', '${MANAGER_ID_FOR_SQL}', now() - interval '10 minutes') returning id as g \\gset
    set role service_role;
    select public.create_ai_insight_draft(:'g'::uuid, $json$${json}$json$::jsonb, :'h', 'test-model', 'p1', 's1', 10, 10, 10);
    reset role;
  `);
  return out.split("\n").filter((line) => /^[0-9a-f-]{36}$/.test(line)).at(-1)!;
}
function changeReview(): () => void {
  const [id, feedback, updatedAt] = sql(`select id || '|' || feedback || '|' || updated_at::text from public.performance_reviews where employee_id = '${AMARA}' and review_month = '2026-06-01';`).split("|");
  sql(`update public.performance_reviews set feedback = feedback || ' Edited later.' where id = '${id}';`);
  return () =>
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${id}';
      set session_replication_role = origin;
    `);
}
const panel = (page: Page) => page.getByRole("region", { name: "AI performance insights" });
const generate = (page: Page, name: string | RegExp = /Generat/) => panel(page).getByRole("button", { name });

test("a stale draft is labelled out of date, and cannot be approved", async ({ page }) => {
  seedDraft("STALE-DRAFT-WORDING.");
  const restore = changeReview();
  try {
    await page.goto(PAGE);
    await expect(panel(page).getByTestId("insight-status")).toContainText("out of date");
    await expect(panel(page).getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
    await expect(panel(page).getByText(/can not be approved/).first()).toBeVisible();
    await expect(generate(page, "Generate again")).toBeEnabled();
  } finally {
    restore();
  }
});

test("a draft that matches the current reviews is not offered for regeneration", async ({ page }) => {
  seedDraft("CURRENT-DRAFT.");
  await page.goto(PAGE);
  await expect(panel(page).getByTestId("insight-status")).not.toContainText("out of date");
  await expect(panel(page).getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await expect(generate(page, "Generate again")).toBeDisabled();
  await expect(panel(page).getByTestId("generate-hint")).toContainText("Nothing to generate");
});

test("replacing a stale draft asks first; unsaved edits are named; cancelling keeps them exactly", async ({ page }) => {
  seedDraft("REPLACE-ME.");
  const restore = changeReview();
  try {
    await page.goto(PAGE);
    await page.waitForLoadState("networkidle"); // hydrated: text typed before React takes over the textarea is overwritten by the saved draft
    const summary = panel(page).getByLabel("Summary");
    await summary.fill("My careful edit, not yet saved.");
    // React has seen the edit (not just the DOM) before anything else is done.
    await expect(panel(page).getByText("You have unsaved changes.")).toBeVisible();
    await generate(page, "Generate again").click();
    const dialog = page.getByRole("alertdialog", { name: "Replace the current draft?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("You have edits that are not saved. They will be lost.");
    await expect(dialog).toContainText("can not be brought back");
    await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(summary).toHaveValue("My careful edit, not yet saved.");
    // Nothing was started.
    expect(sql(`select count(*) from public.ai_insight_generations where created_at > now() - interval '1 minute';`)).toBe("0");
  } finally {
    restore();
  }
});

test("without unsaved edits the warning is not shown, and a confirmed request that fails leaves the draft and any edits alone", async ({ page }) => {
  seedDraft("KEEP-ME-IF-IT-FAILS.");
  const restore = changeReview();
  try {
    await page.goto(PAGE);
    await generate(page, "Generate again").click();
    const dialog = page.getByRole("alertdialog", { name: "Replace the current draft?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("unsaved-warning")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    // Edit, then confirm: the function is not running in this suite, so the request fails, and nothing is lost.
    await panel(page).getByLabel("Summary").fill("Edited and then a failed replacement.");
    await generate(page, "Generate again").click();
    await expect(dialog.getByTestId("unsaved-warning")).toBeVisible();
    await dialog.getByRole("button", { name: "Replace draft" }).click();
    await expect(panel(page).getByRole("alert")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(panel(page).getByLabel("Summary")).toHaveValue("Edited and then a failed replacement.");
    expect(sql(`select count(*) from public.ai_insights where status = 'draft';`)).toBe("1");
  } finally {
    restore();
  }
});

test("a run in progress is shown on a fresh visit, blocks generating, and the page follows it to the end", async ({ page }) => {
  sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${AMARA}', '${MANAGER_ID_FOR_SQL}', now() - interval '30 seconds');`);
  await page.goto(PAGE);
  await expect(panel(page).getByTestId("generation-running")).toContainText("is being generated");
  await expect(generate(page, /Generating/)).toBeDisabled();
  // It fails in the background. The page notices without a reload.
  sql("update public.ai_insight_generations set status = 'failed', error_code = 'http_5xx' where status = 'running';");
  await expect(panel(page).getByTestId("generation-failed")).toContainText("The AI service was not available.", { timeout: 15_000 });
  await expect(panel(page).getByTestId("generation-running")).toHaveCount(0);
});

test("a run stuck past the limit is not shown as running", async ({ page }) => {
  sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${AMARA}', '${MANAGER_ID_FOR_SQL}', now() - interval '5 minutes');`);
  await page.goto(PAGE);
  await expect(panel(page).getByTestId("generation-running")).toHaveCount(0);
  await expect(panel(page).getByTestId("generation-failed")).toContainText("did not finish");
  await expect(generate(page, "Generate insights")).toBeEnabled();
});

test("the cooldown counts down live and the button comes back when it ends", async ({ page }) => {
  sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
       values ('${AMARA}', '${MANAGER_ID_FOR_SQL}', 'failed', 'http_5xx', now() - interval '54 seconds');`);
  await page.goto(PAGE);
  const hint = panel(page).getByTestId("generate-hint");
  await expect(generate(page, "Generate insights")).toBeDisabled();
  await expect(hint).toContainText(/can be generated in \d+ seconds?/);
  const first = Number(/in (\d+) second/.exec((await hint.textContent()) ?? "")?.[1]);
  expect(first).toBeLessThanOrEqual(6);
  await page.waitForTimeout(2200);
  const later = Number(/in (\d+) second/.exec((await hint.textContent()) ?? "")?.[1]);
  expect(later).toBeLessThan(first);
  await expect(generate(page, "Generate insights")).toBeEnabled({ timeout: 10_000 });
});

test("at the daily limit generating is disabled with the reason, and the usage panel shows the counts", async ({ page }) => {
  sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, input_tokens, output_tokens, provider_requests, created_at)
       select '${employeeId("emp-005")}', '${MANAGER_ID_FOR_SQL}', 'failed', 'http_5xx', 100, 0, 1, now() - ((10 + g) || ' minutes')::interval from generate_series(1, 30) g;`);
  await page.goto(PAGE);
  await expect(generate(page, "Generate insights")).toBeDisabled();
  await expect(panel(page).getByTestId("generate-hint")).toContainText("all 30 of today's generations");
  const usage = panel(page).getByTestId("generation-usage");
  await usage.locator("summary").click();
  await expect(usage).toContainText("30 of 30 (0 left, 30 failed)");
  await expect(usage).toContainText("3,000 in, 0 out");
  await expect(usage).toContainText("Review text and generated wording are never shown here.");
});

test("a stale approved insight is labelled out of date, says the employee no longer sees it, and can be regenerated without a prompt", async ({ page }) => {
  const id = seedDraft("APPROVED-THEN-STALE.");
  sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"f0000000-0000-4000-8000-000000000001","role":"authenticated"}', false);
    update public.ai_insights set status = 'approved' where id = '${id}';
  `);
  const restore = changeReview();
  try {
    await page.goto(PAGE);
    await expect(panel(page).getByTestId("insight-status")).toContainText("Approved · out of date");
    await expect(panel(page).getByTestId("approval-note")).toContainText("no longer shown to the employee");
    await generate(page, "Generate again").click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally {
    restore();
  }
});

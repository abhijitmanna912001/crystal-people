import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { employeeId, storageStatePath } from "./support/accounts";
import { MANAGER_ID_FOR_SQL, restoreReviewBaseline, reviewsOf, sql } from "./support/db";
import { newWatchedContext } from "./support/session";

// The employee's AI Performance Insights section on /employee, end to end.
// Synthetic data only. Insights are created the way the Edge Function creates
// them (the service-role SQL function), and approved or rejected by the seeded
// manager through the real page, so the whole path is exercised: manager click,
// Server Action, database guard, row policy, employee page.
//
// Amara (emp-001) is the signed-in employee under test; the seeded "other employee"
// login (Bastian) checks that nobody else sees her insight. Nothing seeded is left changed: insights are removed after
// each test and a changed review is put back exactly (the global teardown also
// checks the baseline).
const AMARA = employeeId("emp-001");
const MANAGER_PAGE = (id: string) => `/manager/employees/${id}`;
const NONE = "No insight has been shared with you yet.";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

test.describe.configure({ mode: "serial" });
test.use({ storageState: storageStatePath("employee") });

function clearInsights() {
  sql("delete from public.ai_insights; delete from public.ai_insight_generations;");
}
test.beforeEach(clearInsights);
test.afterAll(() => {
  clearInsights();
  restoreReviewBaseline();
});

/** The first sentence of an employee's feedback for a month: a quote that really is in the review. */
function quoteFrom(employee: string, month: string): { quote: string; feedback: string } {
  const review = reviewsOf(employee).find((r) => r.month === month);
  if (!review) throw new Error(`no review for ${month}`);
  const feedback = review.feedback.replace(/\s+/g, " ").trim();
  const first = feedback.split(/(?<=\.)\s/)[0];
  return { quote: first.length >= 8 ? first : feedback, feedback };
}

/** Content that passes the shared validator for the employee's real reviews. */
function contentFor(employee: string, summary: string) {
  const jan = quoteFrom(employee, "2026-01");
  const feb = quoteFrom(employee, "2026-02");
  const mar = quoteFrom(employee, "2026-03");
  const ev = (q: { quote: string }, month: string) => ({ month, field: "feedback", quote: q.quote });
  return {
    summary,
    strengths: [
      { title: "Steady start", detail: "The year began with a clear and steady contribution.", evidence: [ev(jan, "2026-01")] },
      { title: "Good teamwork", detail: "Colleagues were supported during February.", evidence: [{ month: "2026-02", field: "teamwork", quote: null }] },
    ],
    improvementAreas: [
      { title: "Planning ahead", detail: "March shows room to plan work earlier.", evidence: [ev(mar, "2026-03")] },
    ],
    nextMonthGoals: [
      {
        goal: "Share a short plan at the start of each week.",
        rationale: "It makes priorities clear for everyone.",
        successMeasure: "A plan is shared in every week of the month.",
        evidence: [ev(feb, "2026-02")],
      },
      {
        goal: "Check attendance commitments early in the month.",
        rationale: "It avoids last minute changes.",
        successMeasure: "No unplanned absences are raised late.",
        evidence: [{ month: "2026-03", field: "attendance", quote: null }],
      },
    ],
  };
}

/** A draft, created the way the Edge Function creates one. Returns the insight id. */
function seedDraft(employee: string, summary: string): string {
  const json = JSON.stringify(contentFor(employee, summary)).replaceAll("$json$", "");
  const out = sql(`
    select private.hash_review_source(private.review_source_canonical('${employee}')) as h \\gset
    insert into public.ai_insight_generations (employee_id, requested_by) values ('${employee}', '${MANAGER_ID_FOR_SQL}') returning id as g \\gset
    set role service_role;
    select public.create_ai_insight_draft(:'g'::uuid, $json$${json}$json$::jsonb, :'h', 'test-model', 'p1', 's1', 10, 10, 10);
    reset role;
  `);
  return out.split("\n").filter((line) => /^[0-9a-f-]{36}$/.test(line)).at(-1)!;
}

async function asManager(browser: Browser, baseURL: string | undefined, run: (page: Page) => Promise<void>) {
  const { context, page, monitor } = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
  try {
    await run(page);
    expect(monitor.problems(), "unexpected browser errors (manager)").toEqual([]);
  } finally {
    await context.close();
  }
}
async function managerApproves(page: Page, employee: string) {
  await page.goto(MANAGER_PAGE(employee));
  await page.getByRole("form", { name: "Edit the AI-generated draft" }).waitFor();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Yes, approve" }).click();
  await expect(page.getByText(/It can not be edited/)).toBeVisible();
}
async function managerRejects(page: Page, employee: string) {
  await page.goto(MANAGER_PAGE(employee));
  await page.getByRole("form", { name: "Edit the AI-generated draft" }).waitFor();
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await page.getByRole("button", { name: "Yes, reject" }).click();
  await expect(page.getByText(/This draft was rejected/)).toBeVisible();
}
const panel = (page: Page) => page.getByRole("region", { name: "AI performance insights" });

test("with no insight, the employee sees the neutral message and the dashboard is unchanged", async ({ page }) => {
  await page.goto("/employee");
  await expect(panel(page)).toContainText(NONE);
  await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Performance overview" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Manager feedback timeline" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Overall average score by month/ })).toBeVisible();
  // The insight section sits below the review history, after the timeline.
  const order = await page.evaluate(() => {
    const timeline = [...document.querySelectorAll("h2")].find((h) => h.textContent === "Manager feedback timeline");
    const insights = [...document.querySelectorAll("h2")].find((h) => h.textContent === "AI performance insights");
    return timeline && insights ? Boolean(timeline.compareDocumentPosition(insights) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
  });
  expect(order).toBe(true);
});

test("a draft is not shown, and its wording is nowhere in the page", async ({ page }) => {
  seedDraft(AMARA, "DRAFT-ONLY-WORDING nobody approved this.");
  await page.goto("/employee");
  await expect(panel(page)).toContainText(NONE);
  expect(await page.content()).not.toContain("DRAFT-ONLY-WORDING");
});

test("after the manager approves, the employee sees it labelled, dated and with working evidence; the other employee does not", async ({ page, browser, baseURL }) => {
  const insightId = seedDraft(AMARA, "APPROVED-SUMMARY the year started steadily.");
  await asManager(browser, baseURL, (managerPage) => managerApproves(managerPage, AMARA));
  expect(sql(`select status from public.ai_insights where id = '${insightId}';`)).toBe("approved");

  await page.goto("/employee");
  const insight = page.getByTestId("my-insight");
  await expect(insight).toBeVisible();
  await expect(insight).toContainText("APPROVED-SUMMARY");
  await expect(page.getByTestId("my-insight-label")).toHaveText("AI-assisted · Manager-approved");
  const approvedOn = sql(`select to_char(approved_at at time zone 'UTC', 'FMMonth FMDD, YYYY') from public.ai_insights where id = '${insightId}';`);
  await expect(insight).toContainText(`Approved on ${approvedOn}`);
  for (const heading of ["Summary", "Strengths", "Improvement areas", "Goals for next month"]) {
    await expect(insight.getByRole("heading", { name: heading })).toBeVisible();
  }
  await expect(insight).toContainText("Steady start");
  await expect(insight).toContainText("Planning ahead");

  // Evidence: the source month and field, and the original review text or score.
  const evidence = insight.getByTestId("evidence");
  await expect(evidence).toHaveCount(5);
  const jan = quoteFrom(AMARA, "2026-01");
  const first = evidence.first();
  await expect(first).toContainText("Jan 2026");
  await expect(first).toContainText("Manager feedback");
  await first.locator("summary").click();
  await expect(first.locator("blockquote")).toContainText(jan.feedback.slice(0, 40));
  await expect(first.locator("mark")).toHaveText(jan.quote);
  const attendance = evidence.filter({ hasText: "Attendance" }).first();
  await attendance.locator("summary").click();
  const stored = reviewsOf(AMARA).find((r) => r.month === "2026-03")!;
  await expect(attendance).toContainText(`Original score, Mar 2026: Attendance ${stored.attendance} of 5`);

  // Nothing in the section links anywhere, and no identifier is in the page.
  await expect(insight.locator("a")).toHaveCount(0);
  await expect(insight.locator("form, button, textarea, input")).toHaveCount(0);
  await expect(insight).not.toContainText(/draft|stale|Marcus|rejected|superseded/i);
  const html = await page.content();
  for (const secret of [insightId, MANAGER_ID_FOR_SQL, "created_by", "approved_by", "get_ai_insight_provenance", "generation_id"]) {
    expect(html, secret).not.toContain(secret);
  }
  expect(await insight.innerHTML()).not.toMatch(UUID);

  // Another employee sees nothing of it.
  const other = await newWatchedContext(browser, baseURL ?? "", storageStatePath("otherEmployee"));
  try {
    await other.page.goto("/employee");
    await expect(panel(other.page)).toContainText(NONE);
    expect(await other.page.content()).not.toContain("APPROVED-SUMMARY");
    expect(other.monitor.problems()).toEqual([]);
  } finally {
    await other.context.close();
  }
});

test("when a review changes, the approved insight disappears from the employee's page", async ({ page, browser, baseURL }) => {
  seedDraft(AMARA, "WILL-GO-STALE summary.");
  await asManager(browser, baseURL, (managerPage) => managerApproves(managerPage, AMARA));
  await page.goto("/employee");
  await expect(page.getByTestId("my-insight")).toBeVisible();

  const [row] = sql(`select id || '|' || feedback || '|' || updated_at::text from public.performance_reviews where employee_id = '${AMARA}' and review_month = '2026-06-01';`).split("\n");
  const [reviewId, feedback, updatedAt] = row.split("|");
  // An ordinary change to a review (the staleness trigger runs).
  sql(`update public.performance_reviews set feedback = feedback || ' Edited later.' where id = '${reviewId}';`);
  try {
    await page.reload();
    await expect(panel(page)).toContainText(NONE);
    expect(await page.content()).not.toContain("WILL-GO-STALE");
    await expect(page.getByTestId("my-insight")).toHaveCount(0);
    // The manager still sees it, marked stale.
    await asManager(browser, baseURL, async (managerPage) => {
      await managerPage.goto(MANAGER_PAGE(AMARA));
      await expect(managerPage.getByText(/A review has changed since/)).toBeVisible();
    });
  } finally {
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${reviewId}';
      set session_replication_role = origin;
    `);
  }
  // Putting the review back does not bring the old approval back.
  await page.reload();
  await expect(panel(page)).toContainText(NONE);
});

test("a rejected draft is never shown", async ({ page, browser, baseURL }) => {
  seedDraft(AMARA, "REJECTED-WORDING not for the employee.");
  await asManager(browser, baseURL, (managerPage) => managerRejects(managerPage, AMARA));
  await page.goto("/employee");
  await expect(panel(page)).toContainText(NONE);
  expect(await page.content()).not.toContain("REJECTED-WORDING");
});

test("a newer approval replaces the earlier one, and a pending draft changes nothing", async ({ page, browser, baseURL }) => {
  seedDraft(AMARA, "FIRST-APPROVED summary.");
  await asManager(browser, baseURL, (managerPage) => managerApproves(managerPage, AMARA));
  seedDraft(AMARA, "PENDING-DRAFT summary.");
  await page.goto("/employee");
  await expect(page.getByTestId("my-insight")).toContainText("FIRST-APPROVED");
  expect(await page.content()).not.toContain("PENDING-DRAFT");
  await asManager(browser, baseURL, (managerPage) => managerApproves(managerPage, AMARA));
  await page.reload();
  await expect(page.getByTestId("my-insight")).toContainText("PENDING-DRAFT");
  expect(await page.content()).not.toContain("FIRST-APPROVED");
  expect(sql(`select count(*) from public.ai_insights where employee_id = '${AMARA}' and status = 'superseded';`)).toBe("1");
});

test("the employee page and its scripts carry no manager code, secret or service key", async ({ page }) => {
  seedDraft(AMARA, "BUNDLE-CHECK summary.");
  const scripts: string[] = [];
  page.on("response", async (response) => {
    if (response.url().includes("/_next/static/") && response.url().endsWith(".js")) scripts.push(await response.text().catch(() => ""));
  });
  await page.goto("/employee");
  await expect(panel(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const all = scripts.join("\n");
  expect(all.length).toBeGreaterThan(0);
  for (const forbidden of ["saveInsightDraft", "approveInsight", "rejectInsight", "generateInsight", "Yes, approve", "get_ai_insight_provenance", "service_role", "OPENAI", "validateInsightContent"]) {
    expect(all, forbidden).not.toContain(forbidden);
  }
});

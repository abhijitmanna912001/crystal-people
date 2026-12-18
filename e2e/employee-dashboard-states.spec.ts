import type { Browser, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { ACCOUNTS, DEMO_PASSWORD, employeeId, storageStatePath } from "./support/accounts";
import {
  MANAGER_ID_FOR_SQL,
  TEMP_LOGIN,
  createLogin,
  linkTempLoginTo,
  removeTemporaryAccounts,
  restoreReviewBaseline,
  reviewsOf,
  sql,
} from "./support/db";
import { createReviewViaForm } from "./support/review-form";
import { newWatchedContext, type FreshSession } from "./support/session";

// The employee dashboard for people the seed does not log in: someone with
// gaps in their history, someone whose current month is pending, someone with
// no reviews at all, plus the privacy and freshness checks that need data the
// seed does not have.
//
// ONE temporary login is created for this file and pointed at a different
// employee per test (the server resolves the employee from `auth_user_id` on
// every request, so the same signed-in session becomes a different person).
// That costs a single sign-in. The login, its link and any review written here
// are removed in afterAll, which runs even when a test fails; global-teardown
// removes them again and fails the run if anything is left. Seeded users,
// employees and reviews are never edited.
//
//   emp-017 Quentin Dubois  Feb, Mar, Nov missing; Dec reviewed
//   emp-019 Sven Holmgren   December pending (no review)
//   emp-013 Mateo Silva     starts in December, no reviews
const QUENTIN = employeeId("emp-017");
const SVEN = employeeId("emp-019");
const MATEO = employeeId("emp-013");

const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const label = (month: string) => `${NAMES[Number(month.slice(5)) - 1]} 2026`;
const round1 = (v: number) => Math.round((v + Number.EPSILON) * 10) / 10;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

const kpi = (page: Page, name: string) =>
  page.getByRole("region", { name: "Performance overview" }).getByRole("group", { name, exact: true });
const timelineItem = (page: Page, month: string) =>
  page
    .getByRole("list", { name: "Manager feedback timeline" })
    .getByRole("heading", { level: 3, name: label(month) })
    .locator("xpath=ancestor::li[1]");
const chart = (page: Page) => page.getByRole("img", { name: /Overall average score by month/ });

type TempState = Awaited<ReturnType<FreshSession["context"]["storageState"]>>;
let signedIn: TempState;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser, baseURL }) => {
  removeTemporaryAccounts();
  restoreReviewBaseline();
  createLogin(TEMP_LOGIN);
  linkTempLoginTo(QUENTIN);

  // One real sign-in, through the login form.
  const { context, page } = await newWatchedContext(browser, baseURL ?? "");
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email", { exact: true }).fill(TEMP_LOGIN.email);
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/employee");
  signedIn = await context.storageState();
  await context.close();
});

// Always runs, pass or fail.
test.afterAll(() => {
  removeTemporaryAccounts();
  restoreReviewBaseline();
});

test.beforeEach(() => restoreReviewBaseline());

/** Opens /employee as the temporary login, pointed at `employee`. */
async function openAs(browser: Browser, baseURL: string | undefined, employee: string) {
  linkTempLoginTo(employee);
  const session = await newWatchedContext(browser, baseURL ?? "", signedIn);
  await session.page.goto("/employee");
  await expect(session.page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
  return session;
}

test.describe("an employee with gaps in their history (Quentin Dubois)", () => {
  test("shows each missing month as 'No review' everywhere, and never as a zero", async ({ browser, baseURL }) => {
    const mine = reviewsOf(QUENTIN);
    const reviewedMonths = mine.map((r) => r.month);
    const missing = MONTHS.filter((m) => !reviewedMonths.includes(m) && m !== "2026-12");
    expect(missing).toEqual(["2026-02", "2026-03", "2026-11"]); // the seed, as documented
    const { context, page, monitor } = await openAs(browser, baseURL, QUENTIN);
    try {
      // Overview: averages use the reviews that exist, not 12.
      const all = mine.flatMap((r) => [r.quality, r.attendance, r.teamwork]);
      await expect(kpi(page, "Overall average")).toContainText(round1(mean(all)).toFixed(1));
      await expect(kpi(page, "Completed reviews")).toContainText(String(mine.length));
      await expect(kpi(page, "Completed reviews")).toContainText("of 12 months");

      // Timeline.
      for (const month of missing) {
        const item = timelineItem(page, month);
        await expect(item.getByText("No review", { exact: true })).toBeVisible();
        await expect(item).toContainText("does not count as a score of zero");
        await expect(item.getByText("Manager feedback", { exact: true })).toHaveCount(0);
        await expect(item).not.toContainText("/ 5");
        await expect(item.getByText("Missing", { exact: true })).toHaveCount(0);
      }
      for (const review of mine) {
        await expect(timelineItem(page, review.month)).toContainText(review.feedback);
      }

      // Chart: a dot per review, a marker (and no dot) per missing month.
      await expect(chart(page).locator('[data-status="reviewed"][data-month]')).toHaveCount(mine.length);
      await expect(chart(page).locator('[data-status="missing"][data-month]')).toHaveCount(missing.length);
      for (const month of missing) {
        await expect(chart(page).locator(`[data-status="reviewed"][data-month="${month}"]`)).toHaveCount(0);
      }
      // The line breaks at every gap: one line per run of two or more adjacent reviewed months.
      let runs = 0;
      let current = 0;
      for (const month of MONTHS) {
        if (reviewedMonths.includes(month)) current += 1;
        else {
          if (current >= 2) runs += 1;
          current = 0;
        }
      }
      if (current >= 2) runs += 1;
      expect(runs).toBe(1); // April to October; January and December stand alone
      await expect(chart(page).locator("path[data-segment]")).toHaveCount(runs);
      // No dot is labelled with a zero.
      const dotLabels = await chart(page).locator('g[data-status="reviewed"] text').allTextContents();
      expect(dotLabels).toHaveLength(mine.length);
      expect(dotLabels.every((t) => Number(t) >= 1)).toBe(true);

      // Table.
      await page.getByText("Show the chart data as a table").click();
      const table = page.getByRole("table", { name: /Monthly scores/ });
      for (const month of missing) {
        const row = table.getByRole("rowheader", { name: label(month) }).locator("xpath=ancestor::tr[1]");
        await expect(row.getByRole("cell")).toHaveText(["No review", "No review", "No review", "No review", "No review"]);
      }

      // Criterion strips.
      for (const key of ["outputQuality", "attendance", "teamwork"]) {
        const cells = page.locator(`[data-criterion="${key}"] ol li`);
        await expect(cells).toHaveCount(12);
        for (const month of missing) {
          const index = MONTHS.indexOf(month);
          await expect(cells.nth(index)).toHaveAttribute("data-status", "missing");
          await expect(cells.nth(index)).toContainText(`${label(month)}: no review`);
        }
      }

      // Newest review is December. November has no review, so nothing is compared.
      await expect(page.getByText("No comparison: November 2026 has no review.").first()).toBeVisible();
      await expect(page.locator("main")).not.toContainText("NaN");
      expect(monitor.problems()).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("an employee whose current month is pending (Sven Holmgren)", () => {
  test("marks December as pending, apart from months with no review", async ({ browser, baseURL }) => {
    const mine = reviewsOf(SVEN);
    expect(mine.some((r) => r.month === "2026-12")).toBe(false);
    const { context, page, monitor } = await openAs(browser, baseURL, SVEN);
    try {
      const december = timelineItem(page, "2026-12");
      await expect(december.getByText("Pending", { exact: true })).toBeVisible();
      await expect(december).toContainText("Your review for December 2026 has not been completed yet");
      await expect(december.getByText("Manager feedback", { exact: true })).toHaveCount(0);
      await expect(december).not.toContainText("/ 5");

      await expect(kpi(page, "Completed reviews")).toContainText(`${mine.length}`);
      await expect(chart(page).locator('[data-status="pending"][data-month="2026-12"]')).toHaveCount(1);
      await expect(chart(page).locator('[data-status="missing"][data-month]')).toHaveCount(0);
      await expect(page.locator('[data-criterion="teamwork"] ol li').last()).toHaveAttribute("data-status", "pending");
      await expect(page.locator('[data-criterion="teamwork"] ol li').last()).toContainText("December 2026: review pending");
      // The newest review is November, compared with October.
      await expect(page.getByText(/November 2026:/).first()).toBeVisible();
      expect(monitor.problems()).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("an employee with no reviews yet (Mateo Silva)", () => {
  test("shows plain empty states: no chart, no dashes read as scores, no NaN", async ({ browser, baseURL }) => {
    expect(reviewsOf(MATEO)).toEqual([]);
    const { context, page, monitor } = await openAs(browser, baseURL, MATEO);
    try {
      await expect(kpi(page, "Overall average")).toContainText("No data");
      await expect(kpi(page, "Completed reviews")).toContainText("0");
      await expect(kpi(page, "Completed reviews")).toContainText("of 1 month");
      await expect(page.getByText("No scores yet")).toBeVisible();
      await expect(chart(page)).toHaveCount(0);
      await expect(page.getByRole("table")).toHaveCount(0);
      await expect(page.getByText("No reviews yet", { exact: true }).first()).toBeVisible();
      await expect(page.getByText(/Your manager has not completed a review yet/)).toBeVisible();
      for (const key of ["outputQuality", "attendance", "teamwork"]) {
        await expect(page.locator(`[data-criterion="${key}"]`)).toContainText("No reviews yet");
      }
      await expect(page.locator("main")).not.toContainText(/NaN|Infinity/);
      await expect(page.locator('a[href^="/manager"]')).toHaveCount(0);
      expect(monitor.problems()).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("feedback privacy", () => {
  // A unique, recognisable feedback text on ONE employee's review. If it ever
  // shows up for anyone else, in the page, the HTML or the framework payload,
  // the test fails.
  test("one employee's feedback never reaches another employee, in the page or in raw responses", async ({
    browser,
    baseURL,
  }) => {
    const marker = `PRIVATE-MARKER-${Date.now().toString(36)}`;
    sql(`
      insert into public.performance_reviews (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
      values (gen_random_uuid(), '${MATEO}', '2026-12-01', 4, 4, 4, '${marker}', '${MANAGER_ID_FOR_SQL}');
    `);

    /** Reads /employee as HTML and as the framework payload, with the session `request` was built from. */
    const rawResponses = async (page: Page) => ({
      html: await (await page.request.get("/employee")).text(),
      rsc: await (await page.request.get("/employee", { headers: { rsc: "1" } })).text(),
    });

    // 1. The owner sees it.
    const owner = await openAs(browser, baseURL, MATEO);
    try {
      await expect(timelineItem(owner.page, "2026-12")).toContainText(marker);
      const raw = await rawResponses(owner.page);
      expect(raw.html, "control: html").toContain(marker);
      expect(raw.rsc, "control: rsc").toContain(marker);
    } finally {
      await owner.context.close();
    }

    // 2. The same session, pointed at another employee, does not.
    const colleague = await openAs(browser, baseURL, QUENTIN);
    try {
      await expect(colleague.page.locator("body")).not.toContainText(marker);
      const raw = await rawResponses(colleague.page);
      expect(raw.html).not.toContain(marker);
      expect(raw.rsc).not.toContain(marker);
      expect(raw.html).not.toContain("Mateo Silva");
      expect(colleague.monitor.problems()).toEqual([]);
    } finally {
      await colleague.context.close();
    }

    // 3. Neither do the two seeded employee logins.
    for (const account of ["employee", "otherEmployee"] as const) {
      const other = await newWatchedContext(browser, baseURL ?? "", storageStatePath(account));
      try {
        await other.page.goto("/employee");
        await expect(other.page.getByRole("button", { name: `User menu: ${ACCOUNTS[account].name}` })).toBeVisible();
        await expect(other.page.locator("body")).not.toContainText(marker);
        const raw = await rawResponses(other.page);
        expect(raw.html, account).not.toContain(marker);
        expect(raw.rsc, account).not.toContain(marker);
        // Asking for the manager's view of that employee is refused too.
        for (const route of [`/manager/employees/${MATEO}`, `/manager/employees/${MATEO}/review/2026-12`]) {
          for (const headers of [{}, { rsc: "1" }] as Array<Record<string, string>>) {
            const body = await (await other.page.request.get(route, { headers, maxRedirects: 0 })).text();
            expect(body, `${account} ${route}`).not.toContain(marker);
          }
        }
      } finally {
        await other.context.close();
      }
    }

    // 4. Control: the manager can read it, so the checks above can fail.
    const manager = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    try {
      const body = await (await manager.page.request.get(`/manager/employees/${MATEO}`)).text();
      expect(body, "control: manager").toContain(marker);
    } finally {
      await manager.context.close();
    }
  });
});

test.describe("freshness", () => {
  test("a review a manager saves appears on the employee's open dashboard on the next navigation, with no reload", async ({
    browser,
    baseURL,
  }) => {
    const feedback = `Fresh feedback ${Date.now().toString(36)}`;
    const employee = await openAs(browser, baseURL, SVEN);
    const manager = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    try {
      await expect(timelineItem(employee.page, "2026-12").getByText("Pending", { exact: true })).toBeVisible();
      await expect(kpi(employee.page, "Latest review")).not.toContainText("Dec 2026");
      await employee.page.waitForLoadState("networkidle");

      await createReviewViaForm(manager.page, SVEN, "2026-12", [5, 4, 3], feedback);

      // The employee's page is still open. A client navigation (no reload) fetches fresh data.
      await employee.page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "My Performance" }).click();
      const december = timelineItem(employee.page, "2026-12");
      await expect(december.getByText("Reviewed", { exact: true })).toBeVisible();
      await expect(december).toContainText(feedback);
      await expect(december).toContainText("Overall 4.0");
      await expect(kpi(employee.page, "Latest review")).toContainText("Dec 2026");
      await expect(employee.page.locator('[data-status="pending"][data-month]')).toHaveCount(0);
      expect(employee.monitor.problems()).toEqual([]);
      expect(manager.monitor.problems()).toEqual([]);
    } finally {
      await employee.context.close();
      await manager.context.close();
    }
  });

  test("an edit by the manager shows up the same way", async ({ browser, baseURL }) => {
    sql(`
      insert into public.performance_reviews (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
      values (gen_random_uuid(), '${SVEN}', '2026-12-01', 2, 2, 2, 'Before the edit.', '${MANAGER_ID_FOR_SQL}');
    `);
    const employee = await openAs(browser, baseURL, SVEN);
    const manager = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    try {
      await expect(timelineItem(employee.page, "2026-12")).toContainText("Before the edit.");
      await employee.page.waitForLoadState("networkidle");

      await manager.page.goto(`/manager/employees/${SVEN}/review/2026-12`);
      await manager.page.waitForLoadState("networkidle");
      await manager.page.getByRole("radiogroup", { name: "Teamwork" }).getByText("5", { exact: true }).click();
      await manager.page.getByRole("textbox", { name: "Manager feedback" }).fill("After the edit.");
      await manager.page.getByRole("button", { name: "Save changes" }).click();
      await expect(manager.page.getByRole("status").filter({ hasText: "Review for December 2026 updated." })).toBeVisible();

      await employee.page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "My Performance" }).click();
      await expect(timelineItem(employee.page, "2026-12")).toContainText("After the edit.");
      await expect(timelineItem(employee.page, "2026-12")).not.toContainText("Before the edit.");
    } finally {
      await employee.context.close();
      await manager.context.close();
    }
  });
});

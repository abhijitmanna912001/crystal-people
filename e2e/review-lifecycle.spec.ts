import type { APIRequestContext, Page, Request } from "@playwright/test";
import { request as playwrightRequest } from "@playwright/test";

import { expect, test } from "./fixtures";
import { MANAGER_ID, employeeId, storageStatePath } from "./support/accounts";
import { restoreReviewBaseline, sql } from "./support/db";
import { newWatchedContext } from "./support/session";

// The review lifecycle against the REAL database: create, edit, validation,
// duplicate protection, freshness and forged Server Action calls.
//
// This is the only spec that writes. It runs in the `mutating` project (one
// worker, after every read-only spec) and restores the seeded baseline before
// each test, so tests are independent and the seed is left as it was found.
//
// Employees used (see supabase/seed.sql):
//   emp-019 Sven Holmgren   December 2026 pending (no review)
//   emp-013 Mateo Silva     starts December 2026, no reviews at all
//   emp-017 Quentin Dubois  months 2026-02/03/11 missing
const SVEN = employeeId("emp-019");
const MATEO = employeeId("emp-013");
const QUENTIN = employeeId("emp-017");
const FEEDBACK = "Written in an end-to-end test.";

test.use({ storageState: storageStatePath("manager") });

test.beforeEach(() => restoreReviewBaseline());
test.afterAll(() => restoreReviewBaseline());

// ---- helpers ---------------------------------------------------------------

async function start(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle"); // hydrated, so clicks reach React
}
const group = (page: Page, name: string) => page.getByRole("radiogroup", { name });
const feedbackBox = (page: Page) => page.getByRole("textbox", { name: "Manager feedback" });
const completed = (page: Page) => page.getByRole("group", { name: "Completed reviews" });
const history = (page: Page) => page.getByRole("list", { name: "Monthly review history" });
const kpi = (page: Page, name: string) => page.getByRole("group", { name });
const monthItem = (page: Page, month: string) =>
  page.getByRole("heading", { level: 3, name: month }).locator("xpath=ancestor::li[1]");
const savedBanner = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const formStatus = (page: Page) =>
  page.getByRole("form", { name: "Monthly review form" }).getByRole("status");
const linkNamed = (page: Page, name: string) =>
  page.getByRole("link", { name: new RegExp(`^${name.replace(/ /g, "\\s+")}$`) });

/** Clicks the numbered button for a score. The radio itself is visually hidden. */
async function choose(page: Page, criterion: string, score: number) {
  await group(page, criterion).getByText(String(score), { exact: true }).click();
}
async function fillForm(page: Page, scores: [number, number, number], feedback = FEEDBACK) {
  await choose(page, "Output Quality", scores[0]);
  await choose(page, "Attendance", scores[1]);
  await choose(page, "Teamwork", scores[2]);
  await feedbackBox(page).fill(feedback);
}

type Row = {
  quality: number;
  attendance: number;
  teamwork: number;
  feedback: string;
  reviewer: string;
  createdAt: string;
  updatedAt: string;
};
/** The stored review for one employee and month, straight from the database. */
function storedReview(employee: string, month: string): Row | null {
  const out = sql(
    `select output_quality, attendance, teamwork, replace(feedback, '|', '/'), reviewer_id, created_at, updated_at
     from public.performance_reviews where employee_id = '${employee}' and review_month = '${month}-01';`,
  );
  if (!out) return null;
  const [quality, attendance, teamwork, feedback, reviewer, createdAt, updatedAt] = out.split("|");
  return {
    quality: Number(quality),
    attendance: Number(attendance),
    teamwork: Number(teamwork),
    feedback,
    reviewer,
    createdAt,
    updatedAt,
  };
}
const reviewCount = () => Number(sql("select count(*) from public.performance_reviews;"));
const REVIEW_BASELINE = 164;

// ---- creating --------------------------------------------------------------

test.describe("creating a review", () => {
  test("creates December for a pending employee; the dashboard follows without a reload", async ({
    page,
  }) => {
    await start(page, "/manager");
    await expect(kpi(page, "Reviews completed")).toContainText("17");
    await expect(kpi(page, "Reviews pending")).toContainText("3");
    await page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();

    await linkNamed(page, "Create review for December 2026").first().click();

    await expect(page).toHaveURL(new RegExp(`/manager/employees/${SVEN}/review/2026-12$`));
    await expect(page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();
    await expect(page.getByTestId("review-month")).toHaveText("December 2026");
    await fillForm(page, [4, 3, 5]);
    await page.getByRole("button", { name: "Create review" }).click();

    // Back on the employee page with the one-time confirmation and the new review.
    await expect(page).toHaveURL(new RegExp(`/manager/employees/${SVEN}\\?`));
    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    await expect(completed(page)).toContainText("12");
    const december = monthItem(page, "December 2026");
    await expect(december.getByText("Reviewed")).toBeVisible();
    await expect(december).toContainText(FEEDBACK);
    await expect(december).toContainText("Overall 4.0");

    // The database holds exactly that, written for the signed-in manager.
    const stored = storedReview(SVEN, "2026-12");
    expect(stored).toMatchObject({ quality: 4, attendance: 3, teamwork: 5, feedback: FEEDBACK });
    expect(stored?.reviewer).toBe(MANAGER_ID);
    expect(reviewCount()).toBe(REVIEW_BASELINE + 1);

    // The dashboard reflects it straight away: client navigation, no reload.
    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(page).toHaveURL(/\/manager$/);
    await expect(kpi(page, "Reviews completed")).toContainText("18");
    await expect(kpi(page, "Reviews pending")).toContainText("2");
    const row = page.getByRole("link", { name: "Sven Holmgren", exact: true }).locator("xpath=ancestor::tr");
    await expect(row.getByText("Completed")).toBeVisible();

    // The confirmation is shown once.
    await page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();
    await expect(savedBanner(page, "Review for December 2026 created.")).toHaveCount(0);
    await expect(monthItem(page, "December 2026").getByText("Reviewed")).toBeVisible();
  });

  test("the saved review survives a reload (it is in the database, not in memory)", async ({
    page,
  }) => {
    await start(page, `/manager/employees/${SVEN}/review/2026-12`);
    await fillForm(page, [2, 2, 2], "Persisted.");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();

    await page.goto(`/manager/employees/${SVEN}`);

    await expect(monthItem(page, "December 2026")).toContainText("Persisted.");
    await expect(completed(page)).toContainText("12");
  });

  test("creates a review for a Missing month and leaves the other Missing months alone", async ({
    page,
  }) => {
    await start(page, `/manager/employees/${QUENTIN}`);
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(3);

    await linkNamed(page, "Create review for February 2026").click();
    await expect(page.getByTestId("review-month")).toHaveText("February 2026");
    await fillForm(page, [2, 2, 3]);
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(savedBanner(page, "Review for February 2026 created.")).toBeVisible();
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(2);
    await expect(completed(page)).toContainText("10");
    await expect(monthItem(page, "February 2026").getByText("Reviewed")).toBeVisible();
    await expect(monthItem(page, "March 2026").getByText("Missing")).toBeVisible();
    await expect(monthItem(page, "November 2026").getByText("Missing")).toBeVisible();
    expect(storedReview(QUENTIN, "2026-03")).toBeNull();
  });

  test("creates the first review for an employee who has none", async ({ page }) => {
    await start(page, `/manager/employees/${MATEO}`);
    await linkNamed(page, "Create review for December 2026").click();
    await fillForm(page, [3, 3, 3]);
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    await expect(history(page).getByRole("heading", { level: 3 })).toHaveCount(1);
    await expect(completed(page)).toContainText("of 1 month");
    await expect(kpi(page, "Overall average")).toContainText("3.0");
  });

  test("a review can be created with the keyboard alone", async ({ page }) => {
    await start(page, `/manager/employees/${MATEO}/review/2026-12`);
    const first = (criterion: string) => group(page, criterion).getByRole("radio").first();

    await page.getByRole("link", { name: "Back to Mateo Silva" }).focus();
    await page.keyboard.press("Tab");
    await expect(first("Output Quality")).toBeFocused();
    await page.keyboard.press("Space"); // selects 1
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(group(page, "Output Quality").getByRole("radio", { name: "3" })).toBeChecked();

    await page.keyboard.press("Tab");
    await expect(first("Attendance")).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(group(page, "Attendance").getByRole("radio", { name: "4" })).toBeChecked();

    await page.keyboard.press("Tab");
    await expect(first("Teamwork")).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowLeft"); // wraps from 1 to 5
    await expect(group(page, "Teamwork").getByRole("radio", { name: "5" })).toBeChecked();

    await page.keyboard.press("Tab");
    await expect(feedbackBox(page)).toBeFocused();
    await page.keyboard.type("Keyboard only.");

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Create review" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(monthItem(page, "December 2026")).toContainText("Keyboard only.");
    await expect(monthItem(page, "December 2026")).toContainText("Overall 4.0");
    expect(storedReview(MATEO, "2026-12")).toMatchObject({ quality: 3, attendance: 4, teamwork: 5 });
  });

  test("feedback of exactly 1,000 characters is saved; the counter and limit are enforced first", async ({
    page,
  }) => {
    await start(page, `/manager/employees/${MATEO}/review/2026-12`);
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await choose(page, criterion, 4);
    }
    await feedbackBox(page).fill("a".repeat(1001));
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(
      page.getByRole("form", { name: "Monthly review form" }).getByRole("alert"),
    ).toContainText("Feedback must be 1,000 characters or fewer.");
    expect(reviewCount()).toBe(REVIEW_BASELINE);

    await feedbackBox(page).fill("a".repeat(1000));
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    expect(sql(`select char_length(feedback) from public.performance_reviews where employee_id='${MATEO}';`)).toBe("1000");
  });

  test("Cancel after typing stores nothing", async ({ page }) => {
    await start(page, `/manager/employees/${SVEN}/review/2026-12`);
    await fillForm(page, [1, 1, 1], "Never saved.");

    await page.getByRole("link", { name: "Cancel" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();
    await expect(monthItem(page, "December 2026").getByText("Pending")).toBeVisible();
    expect(reviewCount()).toBe(REVIEW_BASELINE);
  });
});

// ---- editing ---------------------------------------------------------------

test.describe("editing a review", () => {
  test("a created review can be edited: pre-filled, saved once, never duplicated", async ({
    page,
  }) => {
    await start(page, `/manager/employees/${SVEN}/review/2026-12`);
    await fillForm(page, [4, 4, 4], "First version.");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(completed(page)).toContainText("12");
    const first = storedReview(SVEN, "2026-12");

    // The same month can only be edited now. There is no way to create it again.
    await linkNamed(page, "Edit review for December 2026").click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await expect(group(page, "Output Quality").getByRole("radio", { name: "4" })).toBeChecked();
    await expect(feedbackBox(page)).toHaveValue("First version.");
    await fillForm(page, [5, 2, 1], "Second version.");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(savedBanner(page, "Review for December 2026 updated.")).toBeVisible();
    await expect(completed(page)).toContainText("12");
    await expect(history(page).getByRole("heading", { level: 3, name: "December 2026" })).toHaveCount(1);
    await expect(monthItem(page, "December 2026")).toContainText("Second version.");

    const second = storedReview(SVEN, "2026-12");
    expect(second).toMatchObject({ quality: 5, attendance: 2, teamwork: 1, feedback: "Second version." });
    expect(second?.createdAt).toBe(first?.createdAt); // same row, not a replacement
    expect(second?.reviewer).toBe(MANAGER_ID);
    // Ordering, not timing: the database stamps a later updated_at on every edit.
    expect(Date.parse(`${second?.updatedAt}Z`)).toBeGreaterThan(Date.parse(`${first?.updatedAt}Z`));
    expect(reviewCount()).toBe(REVIEW_BASELINE + 1);

    // Browser Back returns to the form, which shows the saved review, not a stale draft.
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(feedbackBox(page)).toHaveValue("Second version.");
  });

  test("a seeded review opens as an edit with its stored values, and Cancel leaves it unchanged", async ({
    page,
  }) => {
    const before = storedReview(employeeId("emp-001"), "2026-12");
    await start(page, `/manager/employees/${employeeId("emp-001")}`);
    await page.getByRole("link", { name: "Edit December 2026 review" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(group(page, criterion).getByRole("radio", { name: String(before?.quality) })).toBeChecked();
    }
    await fillForm(page, [1, 1, 1], "Never saved.");
    await page.getByRole("link", { name: "Cancel" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Amara Okafor" })).toBeVisible();
    expect(storedReview(employeeId("emp-001"), "2026-12")).toEqual(before);
  });
});

// ---- duplicates and freshness (two browsers) --------------------------------

test.describe("two managers at once", () => {
  test("a duplicate create is refused: nothing is added twice and the first review is not overwritten", async ({
    browser,
    baseURL,
  }) => {
    const a = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    const b = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    try {
      // A opens the empty form first.
      await start(a.page, `/manager/employees/${SVEN}/review/2026-12`);
      await expect(a.page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();

      // B creates the review while A's form is still open.
      await start(b.page, `/manager/employees/${SVEN}/review/2026-12`);
      await fillForm(b.page, [5, 5, 5], "Written by B.");
      await b.page.getByRole("button", { name: "Create review" }).click();
      await expect(savedBanner(b.page, "Review for December 2026 created.")).toBeVisible();

      // A submits a different review for the same month.
      await fillForm(a.page, [1, 1, 1], "Written by A.");
      await a.page.getByRole("button", { name: "Create review" }).click();

      await expect(
        formStatus(a.page).filter({ hasText: "A review for December 2026 already exists, so nothing was added twice" }),
      ).toBeVisible();
      await expect(a.page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
      expect(reviewCount()).toBe(REVIEW_BASELINE + 1);
      expect(storedReview(SVEN, "2026-12")).toMatchObject({ quality: 5, feedback: "Written by B." });

      // The form is now an explicit edit. Saving it replaces B's text on purpose.
      await a.page.getByRole("button", { name: "Save changes" }).click();
      await expect(savedBanner(a.page, "Review for December 2026 updated.")).toBeVisible();
      expect(storedReview(SVEN, "2026-12")).toMatchObject({ quality: 1, feedback: "Written by A." });
      expect(reviewCount()).toBe(REVIEW_BASELINE + 1);

      expect(a.monitor.problems()).toEqual([]);
      expect(b.monitor.problems()).toEqual([]);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test("a change made elsewhere is visible on the next navigation (no stale cache)", async ({
    browser,
    baseURL,
  }) => {
    const a = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    const b = await newWatchedContext(browser, baseURL ?? "", storageStatePath("manager"));
    try {
      await start(a.page, "/manager");
      await expect(kpi(a.page, "Reviews pending")).toContainText("3");
      await a.page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
      await expect(monthItem(a.page, "December 2026").getByText("Pending")).toBeVisible();

      // B creates it.
      await start(b.page, `/manager/employees/${SVEN}/review/2026-12`);
      await fillForm(b.page, [4, 4, 4], "Created in the other browser.");
      await b.page.getByRole("button", { name: "Create review" }).click();
      await expect(savedBanner(b.page, "Review for December 2026 created.")).toBeVisible();

      // A moves between pages with client navigation only. No reload.
      await a.page.getByRole("link", { name: "Back to overview" }).click();
      await expect(kpi(a.page, "Reviews completed")).toContainText("18");
      await expect(kpi(a.page, "Reviews pending")).toContainText("2");
      await a.page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
      await expect(monthItem(a.page, "December 2026")).toContainText("Created in the other browser.");

      // The same holds for an edit: A reopens the form and sees B's newest values.
      await start(b.page, `/manager/employees/${SVEN}/review/2026-12`);
      await fillForm(b.page, [2, 2, 2], "Edited in the other browser.");
      await b.page.getByRole("button", { name: "Save changes" }).click();
      await expect(savedBanner(b.page, "Review for December 2026 updated.")).toBeVisible();

      await linkNamed(a.page, "Edit review for December 2026").click();
      await expect(feedbackBox(a.page)).toHaveValue("Edited in the other browser.");

      expect(a.monitor.problems()).toEqual([]);
      expect(b.monitor.problems()).toEqual([]);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});

// ---- forged Server Action calls ---------------------------------------------

/**
 * A Server Action is a public POST endpoint. These tests capture the real
 * request the browser makes when a manager saves, then replay it (and altered
 * copies of it) with other identities and other bodies. Whatever the replay
 * says, the database must end up exactly as the rules allow.
 */
test.describe("forged Server Action requests", () => {
  type Captured = { url: string; headers: Record<string, string>; body: string };

  /** Saves a real review in the browser and returns the request it sent. */
  async function captureSaveRequest(page: Page): Promise<Captured> {
    let captured: Request | null = null;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.headers()["next-action"]) captured = request;
    });
    await start(page, `/manager/employees/${MATEO}/review/2026-12`);
    await fillForm(page, [3, 3, 3], "Original.");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    const request = captured as Request | null;
    if (!request) throw new Error("The save request was not captured");
    const headers = request.headers();
    const body = request.postData();
    if (!body) throw new Error("The save request had no body");
    return {
      url: request.url(),
      headers: {
        "next-action": headers["next-action"],
        "content-type": headers["content-type"],
        ...(headers["next-router-state-tree"]
          ? { "next-router-state-tree": headers["next-router-state-tree"] }
          : {}),
        accept: headers.accept ?? "text/x-component",
      },
      body,
    };
  }

  const replay = (api: APIRequestContext, call: Captured, body = call.body) =>
    api.post(call.url, { headers: call.headers, data: body, maxRedirects: 0 });

  /** Deletes the review the capture step created, so each replay starts clean. */
  const clearCaptured = () => sql(`delete from public.performance_reviews where employee_id = '${MATEO}';`);

  test("an employee replaying the manager's request creates nothing", async ({ page, baseURL }) => {
    const call = await captureSaveRequest(page);
    clearCaptured();

    const api = await playwrightRequest.newContext({
      baseURL,
      storageState: storageStatePath("employee"),
    });
    try {
      const response = await replay(api, call);
      expect(response.status()).toBeLessThan(500);
      expect(await response.text()).toContain("forbidden");
    } finally {
      await api.dispose();
    }
    expect(storedReview(MATEO, "2026-12")).toBeNull();
    expect(reviewCount()).toBe(REVIEW_BASELINE);
  });

  test("a signed-out caller replaying the request creates nothing", async ({ page, baseURL }) => {
    const call = await captureSaveRequest(page);
    clearCaptured();

    // An explicitly empty state: request contexts otherwise inherit the suite's
    // signed-in manager from `test.use({ storageState })`.
    const api = await playwrightRequest.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const response = await replay(api, call);
      expect(response.status()).toBeLessThan(500);
      // The proxy answers a signed-out action call with a redirect to /login;
      // if it ever let one through, the action itself answers "unauthenticated".
      const redirect = response.headers()["x-action-redirect"] ?? "";
      const text = await response.text();
      expect(redirect.startsWith("/login") || text.includes("/login") || text.includes("unauthenticated")).toBe(true);
      expect(redirect).not.toContain("saved=");
    } finally {
      await api.dispose();
    }
    expect(reviewCount()).toBe(REVIEW_BASELINE);
  });

  test("the manager's own replay creates it again exactly once, never a second row", async ({
    page,
    baseURL,
  }) => {
    const call = await captureSaveRequest(page);
    expect(reviewCount()).toBe(REVIEW_BASELINE + 1);

    const api = await playwrightRequest.newContext({
      baseURL,
      storageState: storageStatePath("manager"),
    });
    try {
      // The review already exists, so the repeated create is a duplicate.
      const response = await replay(api, call);
      expect(response.status()).toBeLessThan(500);
      expect(await response.text()).toContain("duplicate");
    } finally {
      await api.dispose();
    }
    expect(reviewCount()).toBe(REVIEW_BASELINE + 1);
    expect(storedReview(MATEO, "2026-12")?.feedback).toBe("Original.");
  });

  test("a manager's tampered bodies are validated on the server and store nothing", async ({
    page,
    baseURL,
  }) => {
    const call = await captureSaveRequest(page);
    clearCaptured();
    const original = JSON.parse(call.body) as [Record<string, unknown>];
    const make = (patch: Record<string, unknown>, values: Record<string, unknown> = {}) =>
      JSON.stringify([
        { ...original[0], ...patch, values: { ...(original[0].values as object), ...values } },
      ]);

    const api = await playwrightRequest.newContext({
      baseURL,
      storageState: storageStatePath("manager"),
    });
    try {
      const attempts: Array<[string, string, string]> = [
        ["score above 5", make({}, { teamwork: "9" }), "invalid"],
        ["fractional score", make({}, { teamwork: "2.5" }), "invalid"],
        ["empty feedback", make({}, { feedback: "   " }), "invalid"],
        ["feedback over 1,000 characters", make({}, { feedback: "x".repeat(1001) }), "invalid"],
        ["numeric score instead of text", make({}, { teamwork: 3 }), "invalid-request"],
        ["month after the window", make({ month: "2027-01" }), "invalid-month"],
        ["month before the employee started", make({ month: "2026-11" }), "invalid-month"],
        ["month that is not a month", make({ month: "2026-13" }), "invalid-request"],
        ["employee id that is not a uuid", make({ employeeId: "emp-013" }), "invalid-request"],
        ["an employee that does not exist", make({ employeeId: "e0000000-0000-4000-8000-0000000000ff" }), "not-found"],
        ["the manager as the reviewed person", make({ employeeId: MANAGER_ID }), "not-found"],
        ["unknown mode", make({ mode: "delete" }), "invalid-request"],
        ["a missing values object", JSON.stringify([{ ...original[0], values: null }]), "invalid-request"],
      ];
      for (const [label, body, expected] of attempts) {
        const response = await replay(api, call, body);
        expect(response.status(), label).toBeLessThan(500);
        expect(await response.text(), label).toContain(expected);
        expect(reviewCount(), `${label} must store nothing`).toBe(REVIEW_BASELINE);
      }
    } finally {
      await api.dispose();
    }
  });

  test("a forged reviewer or extra fields are ignored: the database records the signed-in manager", async ({
    page,
    baseURL,
  }) => {
    const call = await captureSaveRequest(page);
    clearCaptured();
    const original = JSON.parse(call.body) as [Record<string, unknown>];
    const forged = JSON.stringify([
      {
        ...original[0],
        reviewerId: employeeId("emp-001"),
        reviewer_id: employeeId("emp-001"),
        role: "manager",
        values: { ...(original[0].values as object), reviewer_id: employeeId("emp-001"), id: "x" },
      },
    ]);

    const api = await playwrightRequest.newContext({
      baseURL,
      storageState: storageStatePath("manager"),
    });
    try {
      const response = await replay(api, call, forged);
      expect(response.status()).toBeLessThan(500);
    } finally {
      await api.dispose();
    }
    expect(storedReview(MATEO, "2026-12")?.reviewer).toBe(MANAGER_ID);
    expect(reviewCount()).toBe(REVIEW_BASELINE + 1);
  });
});

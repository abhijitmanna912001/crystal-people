import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// Employee detail page and monthly review form (Checkpoint 5). Runs against the
// production build.
//
// The demo keeps saved reviews in the page's memory, so a reload or a typed URL
// (page.goto) throws them away. Every test therefore uses page.goto only to
// START, then moves with clicks, which is client navigation inside the manager
// area. The tests that check the reset do reload on purpose.

const FEEDBACK = "Written in an end-to-end test.";

/** The page has been hydrated once the network is quiet. Needed before the first click. */
async function start(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const group = (page: Page, name: string) => page.getByRole("radiogroup", { name });
const feedbackBox = (page: Page) => page.getByRole("textbox", { name: "Manager feedback" });
const completed = (page: Page) => page.getByRole("group", { name: "Completed reviews" });
const history = (page: Page) => page.getByRole("list", { name: "Monthly review history" });
const monthItem = (page: Page, month: string) =>
  page.getByRole("heading", { level: 3, name: month }).locator("xpath=ancestor::li[1]");
const kpi = (page: Page, name: string) => page.getByRole("group", { name });
/** The form's error summary. Next.js also renders its own role="alert" route announcer. */
const formAlert = (page: Page) => page.getByRole("form", { name: "Monthly review form" }).getByRole("alert");
/** The history section's empty state. The overview cards also say "No reviews yet" in small print. */
const emptyHistory = (page: Page) =>
  page
    .getByRole("heading", { level: 2, name: "Monthly review history" })
    .locator("xpath=ancestor::section[1]")
    .getByText("No reviews yet", { exact: true });
const savedBanner = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: text });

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

/** The link's accessible name joins its text and a screen-reader-only month. */
const linkNamed = (page: Page, name: string) =>
  page.getByRole("link", { name: new RegExp(`^${name.replace(/ /g, "\\s+")}$`) });

async function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

async function heightOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Element has no layout box");
  return box.height;
}

/**
 * Structural accessibility checks that must hold on every screen, including
 * after Next.js has left earlier pages mounted but hidden in the DOM:
 * unique ids, every aria / label reference resolves, heading levels never skip
 * a level, exactly one visible main and h1, and every visible control has a name.
 */
async function expectSoundStructure(page: Page, where: string) {
  const report = await page.evaluate(() => {
    const visible = (element: Element) =>
      (element as HTMLElement).checkVisibility({ checkVisibilityCSS: true });

    const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
    const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);

    const brokenReferences: string[] = [];
    for (const attribute of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      for (const element of document.querySelectorAll(`[${attribute}]`)) {
        for (const id of (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
          if (!document.getElementById(id)) brokenReferences.push(`${attribute}="${id}"`);
        }
      }
    }
    for (const label of document.querySelectorAll("label[for]")) {
      const id = label.getAttribute("for") ?? "";
      if (!document.getElementById(id)) brokenReferences.push(`label for="${id}"`);
    }

    const levels = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")]
      .filter(visible)
      .map((heading) => Number(heading.tagName[1]));
    const skippedHeadingLevels = levels.filter(
      (level, index) => index > 0 && level - levels[index - 1] > 1,
    );

    const unnamedControls = [...document.querySelectorAll("a[href], button, input, textarea, select")]
      .filter(visible)
      .filter((element) => {
        const control = element as HTMLInputElement;
        const named =
          control.getAttribute("aria-label") ||
          control.getAttribute("aria-labelledby") ||
          control.labels?.length ||
          (control.textContent ?? "").trim();
        return !named;
      })
      .map((element) => element.outerHTML.slice(0, 80));

    return {
      duplicateIds,
      brokenReferences,
      skippedHeadingLevels,
      unnamedControls,
      visibleMain: [...document.querySelectorAll("main")].filter(visible).length,
      visibleH1: [...document.querySelectorAll("h1")].filter(visible).length,
      language: document.documentElement.lang,
    };
  });

  expect(report.duplicateIds, `${where}: duplicate ids`).toEqual([]);
  expect(report.brokenReferences, `${where}: references to missing ids`).toEqual([]);
  expect(report.skippedHeadingLevels, `${where}: skipped heading levels`).toEqual([]);
  expect(report.unnamedControls, `${where}: controls without a name`).toEqual([]);
  expect(report.visibleMain, `${where}: visible main landmarks`).toBe(1);
  expect(report.visibleH1, `${where}: visible h1 headings`).toBe(1);
  expect(report.language, `${where}: document language`).toBe("en");
}

test.describe("employee page", () => {
  test("shows the overview, a Missing month and a Pending month without scores", async ({ page }) => {
    await start(page, "/manager/employees/emp-017");

    await expect(page).toHaveTitle("Quentin Dubois · Crystal People");
    await expect(page.getByRole("heading", { level: 1, name: "Quentin Dubois" })).toBeVisible();
    await expect(completed(page)).toContainText("9");
    await expect(completed(page)).toContainText("of 12 months");
    await expect(kpi(page, "Latest review")).toContainText("Dec 2026");

    const november = monthItem(page, "November 2026");
    await expect(november.getByText("Missing")).toBeVisible();
    await expect(november).toContainText("does not count as a score of zero");
    await expect(november).not.toContainText("/ 5");
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(3);
    const months = await history(page).getByRole("heading", { level: 3 }).allTextContents();
    expect(months[0]).toBe("December 2026");
    expect(months).toHaveLength(12);

    await start(page, "/manager/employees/emp-019");
    await expect(monthItem(page, "December 2026").getByText("Pending")).toBeVisible();
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(0);
  });

  test("lists only the months from the employee's start month (a mid-year joiner)", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-007");

    const months = await history(page).getByRole("heading", { level: 3 }).allTextContents();
    expect(months).toHaveLength(9);
    expect(months[0]).toBe("December 2026");
    expect(months.at(-1)).toBe("April 2026");
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(0);
    await expect(completed(page)).toContainText("of 9 months");

    // The first reviewable month opens as an edit of the existing review.
    await linkNamed(page, "Edit review for April 2026").click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(page.getByTestId("review-month")).toHaveText("April 2026");
  });

  test("shows an empty state, not zeros, for an employee with no reviews", async ({ page }) => {
    await start(page, "/manager/employees/emp-013");

    await expect(emptyHistory(page)).toBeVisible();
    await expect(history(page)).toHaveCount(0);
    await expect(kpi(page, "Overall average")).toContainText("—");
    await expect(page.locator("main")).not.toContainText("NaN");
    await expect(
      page.getByRole("link", { name: "Create review for December 2026" }),
    ).toBeVisible();
  });
});

test.describe("creating a review", () => {
  test("creates the December review for a pending employee, and the dashboard follows without a reload", async ({
    page,
  }) => {
    await start(page, "/manager");
    await expect(kpi(page, "Reviews pending")).toContainText("3");
    await page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();

    await linkNamed(page, "Create review for December 2026").first().click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-019\/review\/2026-12$/);
    await expect(page).toHaveTitle("December 2026 review · Sven Holmgren · Crystal People");
    await expect(page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();
    await expect(page.getByTestId("review-month")).toHaveText("December 2026");
    await fillForm(page, [4, 3, 5]);
    await page.getByRole("button", { name: "Create review" }).click();

    // Back on the employee page, with the one-time message and the new review.
    await expect(page).toHaveURL(/\/manager\/employees\/emp-019$/);
    const banner = savedBanner(page, "Review for December 2026 created.");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("in-memory state");
    await expect(banner).toContainText("not stored in a database or in your browser");
    await expect(completed(page)).toContainText("12");
    const december = monthItem(page, "December 2026");
    await expect(december.getByText("Reviewed")).toBeVisible();
    await expect(december.getByText("Demo change")).toBeVisible();
    await expect(december).toContainText(FEEDBACK);
    await expect(december).toContainText("Overall 4.0");
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toBeVisible();

    // The dashboard reflects it straight away: client navigation, no reload.
    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(page).toHaveURL(/\/manager$/);
    await expect(kpi(page, "Reviews completed")).toContainText("18");
    await expect(kpi(page, "Reviews pending")).toContainText("2");
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toBeVisible();
    const row = page.getByRole("link", { name: "Sven Holmgren", exact: true }).locator("xpath=ancestor::tr");
    await expect(row.getByText("Completed")).toBeVisible();

    // The message is shown once.
    await page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();
    await expect(savedBanner(page, "Review for December 2026 created.")).toHaveCount(0);
    await expect(monthItem(page, "December 2026").getByText("Reviewed")).toBeVisible();
  });

  test("creates a review for a Missing month and leaves the other Missing months alone", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-017");
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(3);

    await linkNamed(page, "Create review for February 2026").click();
    await expect(page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();
    await expect(page.getByTestId("review-month")).toHaveText("February 2026");
    await fillForm(page, [2, 2, 3]);
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(savedBanner(page, "Review for February 2026 created.")).toBeVisible();
    await expect(history(page).getByText("Missing", { exact: true })).toHaveCount(2);
    await expect(completed(page)).toContainText("10");
    const february = monthItem(page, "February 2026");
    await expect(february.getByText("Reviewed")).toBeVisible();
    await expect(february.getByText("Demo change")).toBeVisible();
    await expect(monthItem(page, "March 2026").getByText("Missing")).toBeVisible();
    await expect(monthItem(page, "November 2026").getByText("Missing")).toBeVisible();
  });

  test("creates the first review for an employee who has none", async ({ page }) => {
    await start(page, "/manager/employees/emp-013");
    await linkNamed(page, "Create review for December 2026").click();
    await fillForm(page, [3, 3, 3]);
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(emptyHistory(page)).toHaveCount(0);
    await expect(history(page).getByRole("heading", { level: 3 })).toHaveCount(1);
    await expect(completed(page)).toContainText("1");
    await expect(completed(page)).toContainText("of 1 month");
    await expect(kpi(page, "Overall average")).toContainText("3.0");
  });
});

test.describe("editing a review", () => {
  test("edits the December review: pre-filled, saved once, no duplicate, dashboard unchanged in count", async ({
    page,
  }) => {
    await start(page, "/manager");
    await page.getByRole("link", { name: "Amara Okafor", exact: true }).click();
    await expect(completed(page)).toContainText("12");

    await page.getByRole("link", { name: "Edit December 2026 review" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-001\/review\/2026-12$/);
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(group(page, criterion).getByRole("radio", { name: "5" })).toBeChecked();
    }
    await expect(feedbackBox(page)).not.toHaveValue("");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();

    await fillForm(page, [2, 3, 4], "Edited in an end-to-end test.");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-001$/);
    await expect(savedBanner(page, "Review for December 2026 updated.")).toBeVisible();
    const december = monthItem(page, "December 2026");
    await expect(december).toContainText("Overall 3.0");
    await expect(december).toContainText("Edited in an end-to-end test.");
    await expect(december.getByText("Demo change")).toBeVisible();
    await expect(completed(page)).toContainText("12");
    await expect(history(page).getByRole("heading", { level: 3 })).toHaveCount(12);
    await expect(page.getByText("Demo change", { exact: true })).toHaveCount(1);

    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(kpi(page, "Reviews completed")).toContainText("17");
    await expect(kpi(page, "Reviews pending")).toContainText("3");
  });

  test("opening a saved month again edits it: no second review, Save is enabled, Back shows the saved values", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 4, 4], "First version.");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(completed(page)).toContainText("12");

    // The same month can only be edited now. There is no way to create it again.
    await linkNamed(page, "Edit review for December 2026").click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await expect(group(page, "Output Quality").getByRole("radio", { name: "4" })).toBeChecked();
    await expect(feedbackBox(page)).toHaveValue("First version.");
    await fillForm(page, [5, 5, 5], "Second version.");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(savedBanner(page, "Review for December 2026 updated.")).toBeVisible();
    await expect(completed(page)).toContainText("12");
    await expect(history(page).getByRole("heading", { level: 3, name: "December 2026" })).toHaveCount(1);
    await expect(monthItem(page, "December 2026")).toContainText("Second version.");
    await expect(page.getByText("Demo change", { exact: true })).toHaveCount(1);

    // Browser Back returns to the form, which shows the saved review, not an old draft.
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await expect(feedbackBox(page)).toHaveValue("Second version.");
  });
});

test.describe("cancelling", () => {
  test("Cancel returns to the employee page and discards what was typed", async ({ page }) => {
    await start(page, "/manager/employees/emp-001");
    await page.getByRole("link", { name: "Edit December 2026 review" }).click();
    await fillForm(page, [1, 1, 1], "Never saved.");

    await page.getByRole("link", { name: "Cancel" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-001$/);
    await expect(page.getByRole("heading", { level: 1, name: "Amara Okafor" })).toBeVisible();
    await expect(page.getByRole("status")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toHaveCount(0);
    await expect(monthItem(page, "December 2026")).toContainText("Overall 5.0");
    await expect(monthItem(page, "December 2026")).not.toContainText("Never saved.");

    // Opening the form again starts from the saved review, not the abandoned draft.
    await page.getByRole("link", { name: "Edit December 2026 review" }).click();
    await expect(group(page, "Output Quality").getByRole("radio", { name: "5" })).toBeChecked();
    await expect(feedbackBox(page)).not.toHaveValue("Never saved.");
  });

  test("the back link above the form also leaves without saving", async ({ page }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");
    await fillForm(page, [3, 3, 3]);

    await page.getByRole("link", { name: "Back to Mateo Silva" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-013$/);
    await expect(emptyHistory(page)).toBeVisible();
  });
});

test.describe("invalid input", () => {
  test("an empty form shows a summary and an error on every field, and saves nothing", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");

    await page.getByRole("button", { name: "Create review" }).click();

    const alert = formAlert(page);
    await expect(alert).toContainText("Fix 4 problems before saving:");
    for (const message of [
      "Choose a score from 1 to 5 for Output Quality.",
      "Choose a score from 1 to 5 for Attendance.",
      "Choose a score from 1 to 5 for Teamwork.",
      "Enter feedback for this review.",
    ]) {
      await expect(alert.getByRole("link", { name: message })).toBeVisible();
    }
    await expect(page).toHaveURL(/\/emp-013\/review\/2026-12$/);
    // Focus goes to the first invalid field, and every field explains its error.
    await expect(group(page, "Output Quality").getByRole("radio").first()).toBeFocused();
    await expect(group(page, "Output Quality")).toHaveAttribute("aria-invalid", "true");
    await expect(group(page, "Output Quality")).toHaveAccessibleDescription(
      /Choose a score from 1 to 5 for Output Quality\./,
    );
    await expect(feedbackBox(page)).toHaveAttribute("aria-invalid", "true");
    await expect(feedbackBox(page)).toHaveAccessibleDescription(/Enter feedback for this review\./);

    // A summary link moves focus to its field.
    await alert.getByRole("link", { name: "Enter feedback for this review." }).click();
    await expect(feedbackBox(page)).toBeFocused();

    // Errors go away as each field is fixed.
    await choose(page, "Output Quality", 3);
    await expect(alert).toContainText("Fix 3 problems before saving:");
    await choose(page, "Attendance", 3);
    await choose(page, "Teamwork", 3);
    await feedbackBox(page).fill(FEEDBACK);
    await expect(alert).toHaveCount(0);

    // Nothing was saved by the failed attempt: no demo change exists.
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(emptyHistory(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toHaveCount(0);
  });

  test("feedback must have text and fit in 1,000 characters", async ({ page }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await choose(page, criterion, 4);
    }
    const save = page.getByRole("button", { name: "Create review" });

    await feedbackBox(page).fill("   \n  ");
    await save.click();
    await expect(formAlert(page)).toContainText("Enter feedback for this review.");
    await expect(feedbackBox(page)).toBeFocused();

    await feedbackBox(page).fill("a".repeat(1001));
    await expect(page.getByText("1,001 / 1,000 characters")).toBeVisible();
    await save.click();
    await expect(formAlert(page)).toContainText("Feedback must be 1,000 characters or fewer.");
    await expect(page).toHaveURL(/\/emp-013\/review\/2026-12$/);

    await feedbackBox(page).fill("a".repeat(1000));
    await expect(page.getByText("1,000 / 1,000 characters")).toBeVisible();
    await expect(formAlert(page)).toHaveCount(0);
    await save.click();
    await expect(page).toHaveURL(/\/manager\/employees\/emp-013$/);
  });
});

test.describe("demo-only behaviour", () => {
  test("the form says changes are temporary and in memory", async ({ page }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");

    const notice = page.getByText(/Demo only: saved changes are kept in this app's in-memory state/);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("not stored in a database or in your browser");
    await expect(notice).toContainText("lost when you reload the page or leave the manager area");
  });

  test("Reset demo changes puts the dashboard and the employee page back", async ({ page }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 4, 4]);
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(completed(page)).toContainText("12");

    await page.getByRole("button", { name: "Reset demo changes" }).click();

    await expect(completed(page)).toContainText("11");
    await expect(monthItem(page, "December 2026").getByText("Pending")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(kpi(page, "Reviews pending")).toContainText("3");
  });

  test("a reload discards the changes", async ({ page }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 4, 4]);
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(completed(page)).toContainText("12");

    await page.reload();
    await page.waitForLoadState("networkidle");

    await expect(completed(page)).toContainText("11");
    await expect(monthItem(page, "December 2026").getByText("Pending")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toHaveCount(0);
  });

  test("leaving the manager area discards the changes", async ({ page }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 4, 4]);
    await page.getByRole("button", { name: "Create review" }).click();
    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(kpi(page, "Reviews pending")).toContainText("2");

    await page.getByRole("button", { name: /Demo user menu/ }).click();
    await page.getByRole("menuitem", { name: /Employee view/ }).click();
    await expect(page).toHaveURL(/\/employee$/);
    await page.getByRole("button", { name: /Demo user menu/ }).click();
    await page.getByRole("menuitem", { name: /Manager view/ }).click();

    await expect(page).toHaveURL(/\/manager$/);
    await expect(kpi(page, "Reviews pending")).toContainText("3");
    await expect(page.getByRole("button", { name: "Reset demo changes" })).toHaveCount(0);
  });
});

test.describe("routes that do not exist", () => {
  // Same known limitation as the employee page (see manager-dashboard.spec.ts):
  // a path that was not prerendered answers its first request with 200 and the
  // not-found page, and later requests with a real 404. Each test uses a value
  // no earlier run has seen, so the first visit is always the 200 one.
  async function expectNotFound(page: Page, path: string, expectHttpError: (e: { status: number; url: string }) => void) {
    expectHttpError({ status: 404, url: path });
    for (const visit of [1, 2]) {
      const response = await page.goto(path);
      expect(response?.status(), `visit ${visit}`).toBe(visit === 1 ? 200 : 404);
      await expect(page.getByText("This page could not be found.")).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
      await expect(page.getByRole("heading", { name: /Create review|Edit review/ })).toHaveCount(0);
      await expect(page.getByRole("form", { name: "Monthly review form" })).toHaveCount(0);
    }
  }

  test("an unknown employee", async ({ page, expectHttpError }) => {
    await expectNotFound(page, `/manager/employees/unknown-${Date.now()}/review/2026-12`, expectHttpError);
  });

  test("a month that is not a month", async ({ page, expectHttpError }) => {
    await expectNotFound(page, `/manager/employees/emp-001/review/bad-${Date.now()}`, expectHttpError);
  });

  test("a month with an impossible number", async ({ page, expectHttpError }) => {
    await expectNotFound(page, `/manager/employees/emp-001/review/${3000 + (Date.now() % 6000)}-13`, expectHttpError);
  });

  test("a month after December 2026", async ({ page, expectHttpError }) => {
    await expectNotFound(page, `/manager/employees/emp-001/review/${2100 + (Date.now() % 7000)}-06`, expectHttpError);
  });

  test("a month before the employee's review window", async ({ page, expectHttpError }) => {
    await expectNotFound(page, `/manager/employees/emp-001/review/${1000 + (Date.now() % 1000)}-06`, expectHttpError);
  });
});

test.describe("keyboard and accessibility", () => {
  test("a review can be created with the keyboard alone", async ({ page }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");
    const first = (criterion: string) => group(page, criterion).getByRole("radio").first();

    await page.getByRole("link", { name: "Back to Mateo Silva" }).focus();
    await page.keyboard.press("Tab");
    await expect(first("Output Quality")).toBeFocused();
    await page.keyboard.press("Space"); // selects 1
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(group(page, "Output Quality").getByRole("radio", { name: "3" })).toBeChecked();

    await page.keyboard.press("Tab"); // one stop per group, so this leaves Output Quality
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
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Cancel" })).toBeFocused();

    await page.getByRole("button", { name: "Create review" }).focus();
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/manager\/employees\/emp-013$/);
    await expect(monthItem(page, "December 2026")).toContainText("Keyboard only.");
    await expect(monthItem(page, "December 2026")).toContainText("Overall 4.0");
  });

  test("tab order on the employee page: the current-period action, then the history newest first", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-017");

    await page.getByRole("link", { name: "Back to overview" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Edit December 2026 review" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(linkNamed(page, "Edit review for December 2026")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(linkNamed(page, "Create review for November 2026")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(linkNamed(page, "Edit review for October 2026")).toBeFocused();
  });

  test("Enter on a score submits the form, and an invalid form keeps focus on the first problem", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");

    await group(page, "Output Quality").getByRole("radio").first().focus();
    await page.keyboard.press("Enter");

    await expect(formAlert(page)).toBeVisible();
    await expect(group(page, "Output Quality").getByRole("radio").first()).toBeFocused();
  });

  test("the focused score shows a visible focus ring", async ({ page }) => {
    await start(page, "/manager/employees/emp-013/review/2026-12");

    await page.getByRole("link", { name: "Back to Mateo Silva" }).focus();
    await page.keyboard.press("Tab");

    const ring = page.locator('input[type="radio"]:focus + span');
    await expect(ring).toHaveCSS("box-shadow", /0px 0px 0px 3px/);
    await expect(ring).toHaveCSS("border-top-color", "rgb(102, 85, 219)");
  });

  test("the page has one h1, named groups and a named form", async ({ page }) => {
    await start(page, "/manager/employees/emp-001/review/2026-12");

    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    for (const name of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(group(page, name)).toBeVisible();
      await expect(group(page, name).getByRole("radio")).toHaveCount(5);
    }
    await expect(page.getByRole("form", { name: "Monthly review form" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Manager feedback" })).toBeVisible();
    await expect(page.getByTestId("review-month")).toBeVisible();
    await expect(page.getByRole("textbox", { name: /month/i })).toHaveCount(0);
  });
});

test.describe("document structure", () => {
  test("every screen in the create flow is sound, including with earlier pages left hidden in the DOM", async ({
    page,
  }) => {
    await start(page, "/manager");
    await expectSoundStructure(page, "dashboard");

    await page.getByRole("link", { name: "Sven Holmgren", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Sven Holmgren" })).toBeVisible();
    await expectSoundStructure(page, "employee page");

    await linkNamed(page, "Create review for December 2026").first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();
    await expectSoundStructure(page, "empty form");

    await page.getByRole("button", { name: "Create review" }).click();
    await expect(formAlert(page)).toBeVisible();
    await expectSoundStructure(page, "form with errors");

    await fillForm(page, [4, 4, 4]);
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    await expectSoundStructure(page, "employee page after saving");

    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expectSoundStructure(page, "dashboard after saving");
  });

  test("an employee with no reviews is sound too", async ({ page }) => {
    await start(page, "/manager/employees/emp-013");
    await expectSoundStructure(page, "empty employee page");
  });
});

test.describe("reopening a form after Reset demo changes", () => {
  // Next.js keeps the form route mounted but hidden after a save. The form is
  // rebuilt whenever the stored review for its month changes, so a reset made
  // on the employee page is not undone by reopening the old form.
  test("a created review that was reset opens as a fresh Create form, and creating works again", async ({
    page,
  }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 4, 4], "Saved once.");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(completed(page)).toContainText("12");
    await page.getByRole("button", { name: "Reset demo changes" }).click();
    await expect(completed(page)).toContainText("11");

    await linkNamed(page, "Create review for December 2026").first().click();

    await expect(page.getByRole("heading", { level: 1, name: "Create review" })).toBeVisible();
    await expect(feedbackBox(page)).toHaveValue("");
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(group(page, criterion).getByRole("radio", { checked: true })).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: "Create review" })).toBeEnabled();

    await fillForm(page, [2, 2, 2], "Second attempt.");
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/emp-019$/);
    await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
    await expect(monthItem(page, "December 2026")).toContainText("Second attempt.");
    await expect(completed(page)).toContainText("12");
  });

  test("an edited review that was reset reopens with the original review", async ({ page }) => {
    await start(page, "/manager/employees/emp-001");
    await page.getByRole("link", { name: "Edit December 2026 review" }).click();
    await fillForm(page, [1, 1, 1], "An edit I will reset.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(monthItem(page, "December 2026")).toContainText("An edit I will reset.");
    await page.getByRole("button", { name: "Reset demo changes" }).click();
    await expect(monthItem(page, "December 2026")).toContainText("Overall 5.0");

    await page.getByRole("link", { name: "Edit December 2026 review" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(group(page, criterion).getByRole("radio", { name: "5" })).toBeChecked();
    }
    await expect(feedbackBox(page)).not.toHaveValue("An edit I will reset.");
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();

    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(savedBanner(page, "Review for December 2026 updated.")).toBeVisible();
    await expect(history(page).getByRole("heading", { level: 3 })).toHaveCount(12);
  });

  test("saving does not rebuild the form it came from", async ({ page }) => {
    await start(page, "/manager/employees/emp-019");
    await linkNamed(page, "Create review for December 2026").first().click();
    await fillForm(page, [4, 3, 5], "Steady month.");

    await page.getByRole("button", { name: "Create review" }).click();

    // Back on the employee page, then Back again: the form is the saved review
    // as an edit, not a half-saved leftover.
    await expect(page).toHaveURL(/\/manager\/employees\/emp-019$/);
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
    await expect(feedbackBox(page)).toHaveValue("Steady month.");
    await expect(group(page, "Teamwork").getByRole("radio", { name: "5" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });
});

test.describe("responsive layout", () => {
  for (const width of [375, 768, 1280]) {
    test.describe(`${width}px`, () => {
      test.use({ viewport: { width, height: 900 } });

      test("the form fits, with tall controls and score buttons on one row", async ({ page }) => {
        await start(page, "/manager/employees/emp-013/review/2026-12");

        expect(await hasHorizontalOverflow(page)).toBe(false);
        for (const criterion of ["Output Quality", "Attendance", "Teamwork"]) {
          const boxes = await group(page, criterion)
            .getByRole("radio")
            .evaluateAll((inputs) =>
              inputs.map((input) => {
                const button = input.nextElementSibling as HTMLElement;
                const { x, y, width: w, height } = button.getBoundingClientRect();
                return { x, y, width: w, height };
              }),
            );
          expect(boxes).toHaveLength(5);
          for (const box of boxes) {
            expect(box.height).toBeGreaterThanOrEqual(40);
            expect(box.width).toBeGreaterThanOrEqual(40);
            expect(Math.abs(box.y - boxes[0].y)).toBeLessThan(2);
          }
        }
        expect(await heightOf(page.getByRole("button", { name: "Create review" }))).toBeGreaterThanOrEqual(40);
        expect(await heightOf(page.getByRole("link", { name: "Cancel" }))).toBeGreaterThanOrEqual(40);
        expect(await heightOf(feedbackBox(page))).toBeGreaterThanOrEqual(80);
      });

      test("Save and Cancel stack on a phone and sit side by side on larger screens", async ({
        page,
      }) => {
        await start(page, "/manager/employees/emp-013/review/2026-12");

        const save = await page.getByRole("button", { name: "Create review" }).boundingBox();
        const cancel = await page.getByRole("link", { name: "Cancel" }).boundingBox();
        if (!save || !cancel) throw new Error("Missing button boxes");
        if (width === 375) {
          expect(cancel.y).toBeGreaterThan(save.y + save.height - 1);
          expect(Math.abs(save.width - cancel.width)).toBeLessThan(2);
        } else {
          expect(Math.abs(save.y - cancel.y)).toBeLessThan(2);
          expect(cancel.x).toBeGreaterThan(save.x + save.width - 1);
        }
      });

      test("the error summary causes no overflow", async ({ page }) => {
        await start(page, "/manager/employees/emp-013/review/2026-12");

        await page.getByRole("button", { name: "Create review" }).click();

        await expect(formAlert(page)).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);
      });

      test("the saved message and the demo notice fit, on the employee page and the dashboard", async ({
        page,
      }) => {
        await start(page, "/manager/employees/emp-019");
        await linkNamed(page, "Create review for December 2026").first().click();
        await fillForm(page, [4, 4, 4]);
        await page.getByRole("button", { name: "Create review" }).click();

        await expect(savedBanner(page, "Review for December 2026 created.")).toBeVisible();
        const reset = page.getByRole("button", { name: "Reset demo changes" });
        await expect(reset).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);
        expect(await heightOf(reset)).toBeGreaterThanOrEqual(40);
        expect(await heightOf(page.getByRole("button", { name: "Dismiss message" }))).toBeGreaterThanOrEqual(30);

        await page.getByRole("link", { name: "Back to overview" }).click();
        await expect(page.getByRole("button", { name: "Reset demo changes" })).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);
      });

      test("the employee page fits and keeps its review links tall enough", async ({ page }) => {
        await start(page, "/manager/employees/emp-017");

        expect(await hasHorizontalOverflow(page)).toBe(false);
        const links = history(page).getByRole("link");
        const count = await links.count();
        expect(count).toBe(12);
        for (let index = 0; index < count; index += 1) {
          expect(await heightOf(links.nth(index))).toBeGreaterThanOrEqual(40);
        }
      });
    });
  }
});

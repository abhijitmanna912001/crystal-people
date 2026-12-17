import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { employeeId, storageStatePath } from "./support/accounts";
import { expectSoundStructure } from "./support/a11y";

test.use({ storageState: storageStatePath("manager") });

// Employee detail page and monthly review form, READ-ONLY checks. Runs as the
// seeded manager against the production build and the local Supabase stack.
// Creating and editing reviews lives in review-lifecycle.spec.ts.
//
const ID = employeeId;
const FEEDBACK = "Written in an end-to-end test.";

/** The page has been hydrated once the network is quiet. Needed before the first click. */
async function start(page: Page, path: string) {
  await page.goto(path.replace(/emp-\d{3}/, (id) => employeeId(id)));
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

test.describe("employee page", () => {
  test("shows the overview, a Missing month and a Pending month without scores", async ({ page }) => {
    await start(page, "/manager/employees/emp-017");

    await expect(page).toHaveTitle("Employee · Crystal People");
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

test.describe("cancelling", () => {
  test("Cancel returns to the employee page and discards what was typed", async ({ page }) => {
    await start(page, "/manager/employees/emp-001");
    await page.getByRole("link", { name: "Edit December 2026 review" }).click();
    await fillForm(page, [1, 1, 1], "Never saved.");

    await page.getByRole("link", { name: "Cancel" }).click();

    await expect(page).toHaveURL(/\/manager\/employees\/e0000000-0000-4000-8000-000000000001$/);
    await expect(page.getByRole("heading", { level: 1, name: "Amara Okafor" })).toBeVisible();
    await expect(savedBanner(page, "Review for")).toHaveCount(0);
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

    await expect(page).toHaveURL(/\/manager\/employees\/e0000000-0000-4000-8000-000000000013$/);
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
    await expect(page).toHaveURL(/\/e0000000-0000-4000-8000-000000000013\/review\/2026-12$/);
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

    // Nothing was saved by the failed attempt.
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(emptyHistory(page)).toBeVisible();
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
    await expect(page).toHaveURL(/\/e0000000-0000-4000-8000-000000000013\/review\/2026-12$/);

    await feedbackBox(page).fill("a".repeat(1000));
    await expect(page.getByText("1,000 / 1,000 characters")).toBeVisible();
    await expect(formAlert(page)).toHaveCount(0);
    // Exactly 1,000 characters is valid; this read-only test does not submit it
    // (review-lifecycle.spec.ts saves a 1,000-character review).
    await expect(save).toBeEnabled();
  });
});

test.describe("routes that do not exist", () => {
  // A malformed, unknown or out-of-window employee or month shows the same
  // not-found page. Nothing about the form or the employee is revealed.
  async function expectNotFound(page: Page, path: string) {
    await page.goto(path);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(page.getByRole("heading", { name: /Create review|Edit review/ })).toHaveCount(0);
    await expect(page.getByRole("form", { name: "Monthly review form" })).toHaveCount(0);
  }

  test("an unknown employee", async ({ page }) => {
    await expectNotFound(page, "/manager/employees/e0000000-0000-4000-8000-0000000000ff/review/2026-12");
  });

  test("an employee id that is not a uuid", async ({ page }) => {
    await expectNotFound(page, "/manager/employees/emp-001/review/2026-12");
    await expectNotFound(page, "/manager/employees/not-a-uuid");
  });

  test("a month that is not a month", async ({ page }) => {
    await expectNotFound(page, `/manager/employees/${ID("emp-001")}/review/not-a-month`);
  });

  test("a month with an impossible number", async ({ page }) => {
    await expectNotFound(page, `/manager/employees/${ID("emp-001")}/review/2026-13`);
  });

  test("a month after December 2026", async ({ page }) => {
    await expectNotFound(page, `/manager/employees/${ID("emp-001")}/review/2027-01`);
  });

  test("a month before the employee's review window", async ({ page }) => {
    // emp-007 joined in April 2026.
    await expectNotFound(page, `/manager/employees/${ID("emp-007")}/review/2026-03`);
  });
});

test.describe("keyboard and accessibility", () => {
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
  test("every screen in the review flow is sound, including with earlier pages left hidden in the DOM", async ({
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
  });

  test("an employee with no reviews is sound too", async ({ page }) => {
    await start(page, "/manager/employees/emp-013");
    await expectSoundStructure(page, "empty employee page");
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

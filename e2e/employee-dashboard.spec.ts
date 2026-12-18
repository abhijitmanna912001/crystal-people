import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { ACCOUNTS, employeeId, storageStatePath, type AccountKey } from "./support/accounts";
import { expectSoundStructure } from "./support/a11y";
import { reviewsOf, type StoredReview } from "./support/db";

// The employee dashboard (/employee), READ-ONLY, for the two seeded employee
// logins. Every expected number and every feedback text is read from the
// database, so these tests check that the page shows exactly the signed-in
// person's own reviews. Months with gaps, a pending month and an employee with
// no reviews are covered in employee-dashboard-states.spec.ts.

const round1 = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;
const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** A headline card inside the overview section (the criterion cards below repeat some names). */
const kpi = (page: Page, name: string) =>
  page.getByRole("region", { name: "Performance overview" }).getByRole("group", { name, exact: true });
const monthItem = (page: Page, month: string) =>
  page
    .getByRole("list", { name: "Manager feedback timeline" })
    .getByRole("heading", { level: 3, name: monthLabel(month) })
    .locator("xpath=ancestor::li[1]");
const chart = (page: Page) => page.getByRole("img", { name: /Overall average score by month/ });
const hasHorizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

type EmployeeKey = Extract<AccountKey, "employee" | "otherEmployee">;
const CRITERION_KEY: Record<string, string> = { "Output Quality": "outputQuality", Attendance: "attendance", Teamwork: "teamwork" };

const PEOPLE: Array<{ key: EmployeeKey; other: EmployeeKey }> = [
  { key: "employee", other: "otherEmployee" },
  { key: "otherEmployee", other: "employee" },
];

for (const { key, other } of PEOPLE) {
  const me = ACCOUNTS[key];
  const mine: StoredReview[] = reviewsOf(employeeId(me.fixtureId));
  const theirs: StoredReview[] = reviewsOf(employeeId(ACCOUNTS[other].fixtureId));
  // Feedback that exists only on the OTHER employee's reviews: if it ever shows
  // up on this page, someone else's data has leaked.
  // Feedback is built from shared sentences, so a text counts as "theirs only"
  // only when it does not appear inside any of this employee's own texts either.
  const othersOnly = [...new Set(theirs.map((r) => r.feedback))].filter(
    (text) => !mine.some((r) => r.feedback.includes(text)),
  );

  test.describe(`employee dashboard: ${me.name}`, () => {
    test.use({ storageState: storageStatePath(key) });

    test("the seed gives this test something to compare (guards against a vacuous run)", () => {
      expect(mine).toHaveLength(12);
      expect(othersOnly.length).toBeGreaterThan(3);
    });

    test("has the page title, one h1 and the four sections", async ({ page }) => {
      await page.goto("/employee");

      await expect(page).toHaveTitle("My performance · Crystal People");
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
      for (const name of ["Performance overview", "Score history", "Criterion performance", "Manager feedback timeline"]) {
        await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
      }
      await expect(page.getByRole("button", { name: `User menu: ${me.name}` })).toBeVisible();
    });

    test("the overview numbers are this employee's own, from the database", async ({ page }) => {
      await page.goto("/employee");

      const all = mine.flatMap((r) => [r.quality, r.attendance, r.teamwork]);
      await expect(kpi(page, "Overall average")).toContainText(round1(mean(all)).toFixed(1));
      await expect(kpi(page, "Completed reviews")).toContainText("12");
      await expect(kpi(page, "Completed reviews")).toContainText("of 12 months");
      await expect(kpi(page, "Latest review")).toContainText("Dec 2026");
      await expect(kpi(page, "Output Quality")).toContainText(round1(mean(mine.map((r) => r.quality))).toFixed(1));
      await expect(kpi(page, "Attendance")).toContainText(round1(mean(mine.map((r) => r.attendance))).toFixed(1));
      await expect(kpi(page, "Teamwork")).toContainText(round1(mean(mine.map((r) => r.teamwork))).toFixed(1));
    });

    test("the timeline has every month, newest first, each with its own scores and feedback", async ({ page }) => {
      await page.goto("/employee");

      const headings = page
        .getByRole("list", { name: "Manager feedback timeline" })
        .getByRole("heading", { level: 3 });
      await expect(headings).toHaveCount(12);
      await expect(headings.first()).toHaveText("December 2026");
      await expect(headings.last()).toHaveText("January 2026");

      for (const review of mine) {
        const item = monthItem(page, review.month);
        await expect(item.getByText("Reviewed", { exact: true })).toBeVisible();
        await expect(item).toContainText(`Overall ${round1(mean([review.quality, review.attendance, review.teamwork])).toFixed(1)}`);
        await expect(item).toContainText(review.feedback);
        await expect(item.getByText("Manager feedback", { exact: true })).toBeVisible();
      }
    });

    test("the chart has a dot for every review, and its table repeats the same figures", async ({ page }) => {
      await page.goto("/employee");

      await expect(chart(page).locator('[data-status="reviewed"][data-month]')).toHaveCount(12);
      await expect(chart(page).locator('[data-status="missing"], [data-status="pending"]')).toHaveCount(0);

      await page.getByText("Show the chart data as a table").click();
      const table = page.getByRole("table", { name: /Monthly scores, out of 5/ });
      await expect(table).toBeVisible();
      for (const review of mine) {
        const row = table.getByRole("rowheader", { name: monthLabel(review.month) }).locator("xpath=ancestor::tr[1]");
        const cells = row.getByRole("cell");
        await expect(cells.nth(0)).toHaveText("Reviewed");
        await expect(cells.nth(1)).toHaveText(round1(mean([review.quality, review.attendance, review.teamwork])).toFixed(1));
        await expect(cells.nth(2)).toHaveText(String(review.quality));
        await expect(cells.nth(3)).toHaveText(String(review.attendance));
        await expect(cells.nth(4)).toHaveText(String(review.teamwork));
      }
    });

    test("each criterion card shows the real average, newest score and a 12-month strip", async ({ page }) => {
      await page.goto("/employee");

      const criteria = [
        { name: "Output Quality", read: (r: StoredReview) => r.quality },
        { name: "Attendance", read: (r: StoredReview) => r.attendance },
        { name: "Teamwork", read: (r: StoredReview) => r.teamwork },
      ];
      const newest = mine.at(-1) as StoredReview;
      for (const { name, read } of criteria) {
        const card = page.locator(`[data-criterion="${CRITERION_KEY[name]}"]`);
        await expect(card).toContainText(round1(mean(mine.map(read))).toFixed(1));
        await expect(card).toContainText(`${read(newest)} / 5`);
        await expect(card.getByRole("list", { name: `${name} by month` }).getByRole("listitem")).toHaveCount(12);
        // Every month is reviewed, so it reads out as a score: never "no review".
        await expect(card.getByRole("list", { name: `${name} by month` })).not.toContainText("no review");
      }
    });

    test("shows nothing from anyone else: not on the page, and not in the HTML or framework responses", async ({ page }) => {
      await page.goto("/employee");
      await expect(page.getByRole("heading", { level: 3, name: "December 2026" })).toBeVisible();

      const text = await page.locator("main").innerText();
      for (const other of othersOnly) expect(text, `page shows "${other}"`).not.toContain(other);

      // Raw responses carry the same session cookies. HTML first, then the
      // framework's own (RSC) payload, which is what client navigations fetch.
      const responses = {
        html: await (await page.request.get("/employee")).text(),
        rsc: await (await page.request.get("/employee", { headers: { rsc: "1" } })).text(),
      };
      const ownText = mine[0].feedback;
      for (const [kind, body] of Object.entries(responses)) {
        expect(body, `${kind}: control, own feedback is present`).toContain(ownText.slice(0, 40));
        for (const other of othersOnly) expect(body, `${kind} leaked "${other}"`).not.toContain(other);
        expect(body, `${kind} leaked the other employee's name`).not.toContain(ACCOUNTS[other].name);
        expect(body, `${kind} leaked the other employee's email`).not.toContain(ACCOUNTS[other].email);
        expect(body, `${kind} mentions the manager's email`).not.toContain(ACCOUNTS.manager.email);
      }
    });

    test("offers no manager link and no way to create or edit a review", async ({ page }) => {
      await page.goto("/employee");
      await expect(page.getByRole("heading", { level: 3, name: "December 2026" })).toBeVisible();

      await expect(page.locator('a[href^="/manager"]')).toHaveCount(0);
      await expect(page.getByRole("link", { name: /create review|edit review/i })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /create review|save changes/i })).toHaveCount(0);
      await expect(page.getByRole("form")).toHaveCount(0);
    });

    test("is structurally sound (one h1, no skipped levels, every control named)", async ({ page }) => {
      await page.goto("/employee");
      await expect(page.getByRole("heading", { level: 3, name: "December 2026" })).toBeVisible();
      await expectSoundStructure(page, "employee dashboard");
      await page.getByText("Show the chart data as a table").click();
      await expectSoundStructure(page, "employee dashboard with the table open");
    });

    test("the chart region and the table toggle work from the keyboard", async ({ page }) => {
      await page.goto("/employee");
      await page.waitForLoadState("networkidle");
      const region = page.getByRole("group", { name: /Score history chart/ });

      await region.focus();
      await expect(region).toBeFocused();
      await page.keyboard.press("Tab"); // legend is not focusable; next stop is the summary
      const summary = page.getByText("Show the chart data as a table");
      await expect(summary).toBeFocused();
      const table = page.getByRole("table", { name: /Monthly scores/ });
      await expect(table).toBeHidden();
      await page.keyboard.press("Enter");
      await expect(table).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(table).toBeHidden();
    });
  });
}

test.describe("employee dashboard layout", () => {
  test.use({ storageState: storageStatePath("employee") });

  for (const width of [375, 768, 1280]) {
    test.describe(`${width}px`, () => {
      test.use({ viewport: { width, height: 900 } });

      test("fits the screen with no sideways page scroll", async ({ page }) => {
        await page.goto("/employee");
        await expect(page.getByRole("heading", { level: 3, name: "December 2026" })).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);

        await page.getByText("Show the chart data as a table").click();
        await expect(page.getByRole("table", { name: /Monthly scores/ })).toBeVisible();
        expect(await hasHorizontalOverflow(page)).toBe(false);
      });

      test("keeps the chart readable: it scrolls inside its own region when it must", async ({ page }) => {
        await page.goto("/employee");
        const region = page.getByRole("group", { name: /Score history chart/ });
        await expect(region).toBeVisible();

        const { scrollWidth, clientWidth } = await region.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        const svgWidth = (await chart(page).boundingBox())?.width ?? 0;
        expect(svgWidth).toBeGreaterThanOrEqual(555); // never squeezed below its drawn size
        // Scrolls inside its own region exactly when the region is narrower than the drawing.
        if (clientWidth < svgWidth) expect(scrollWidth).toBeGreaterThan(clientWidth);
        else expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
        if (width === 375) expect(clientWidth).toBeLessThan(svgWidth);
      });

      test("lays the criterion cards out as a row only on wide screens, so month cells stay readable", async ({ page }) => {
        await page.goto("/employee");
        await expect(page.getByRole("heading", { level: 3, name: "December 2026" })).toBeVisible();
        const cards = page.locator("[data-criterion]");
        await expect(cards).toHaveCount(3);
        await expect(cards.last()).toBeVisible();
        const boxes = await Promise.all([0, 1, 2].map((i) => cards.nth(i).boundingBox()));
        if (boxes.some((b) => !b)) throw new Error("Missing card boxes");
        const [a, b, c] = boxes as NonNullable<(typeof boxes)[number]>[];
        if (width >= 1280) {
          expect(Math.abs(a.y - b.y)).toBeLessThan(2);
          expect(Math.abs(b.y - c.y)).toBeLessThan(2);
        } else {
          expect(b.y).toBeGreaterThan(a.y + a.height - 1);
          expect(c.y).toBeGreaterThan(b.y + b.height - 1);
        }
        // Every month cell of every strip stays wide enough to read its number.
        for (const li of await page.locator("[data-criterion] ol li").all()) {
          const box = await li.boundingBox();
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(18);
        }
      });
    });
  }
});

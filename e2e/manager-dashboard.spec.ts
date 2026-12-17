import type { Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// Manager dashboard (Checkpoint 4). Runs against the production build.

// Wait for hydration so the filter controls are handled by React.
async function openDashboard(page: Page) {
  await page.goto("/manager");
  await page.waitForLoadState("networkidle");
}

const table = (page: Page) => page.getByRole("table", { name: /Employee performance/ });
const bodyRows = (page: Page) => table(page).locator("tbody tr");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search employees" });
// The filters are Radix Selects: a combobox button that opens a listbox.
const department = (page: Page) => page.getByRole("combobox", { name: "Department" });
const status = (page: Page) => page.getByRole("combobox", { name: "Review status" });
const sort = (page: Page) => page.getByRole("combobox", { name: "Sort by" });

/** Opens a select with the mouse and clicks the named option. */
async function choose(trigger: Locator, option: string) {
  await trigger.click();
  await trigger.page().getByRole("option", { name: option, exact: true }).click();
  await expect(trigger.page().getByRole("listbox")).toHaveCount(0);
}
const rowFor = (page: Page, name: string) =>
  bodyRows(page).filter({ has: page.getByRole("link", { name, exact: true }) });

async function names(page: Page) {
  return bodyRows(page).getByRole("link").allTextContents();
}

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

test.describe("content and metrics", () => {
  test("shows the header, December 2026 period and the four metrics", async ({ page }) => {
    await openDashboard(page);

    await expect(page).toHaveTitle("Manager overview · Crystal People");
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.getByText("Review period: December 2026")).toBeVisible();

    await expect(page.getByRole("group", { name: "Total employees" })).toContainText("20");
    await expect(page.getByRole("group", { name: "Reviews completed" })).toContainText("17");
    await expect(page.getByRole("group", { name: "Reviews pending" })).toContainText("3");
    const average = page.getByRole("group", { name: "Team average (December 2026)" });
    await expect(average).toContainText(/[1-5]\.\d/);
    await expect(average).toContainText("from 17 reviews");
  });

  test("labels the criterion summary as a December 2026 metric", async ({ page }) => {
    await openDashboard(page);

    await expect(
      page.getByRole("heading", { level: 2, name: "Team average by criterion (December 2026)" }),
    ).toBeVisible();
    for (const label of ["Output Quality", "Attendance", "Teamwork"]) {
      await expect(page.getByRole("listitem").filter({ hasText: label }).first()).toBeVisible();
    }
  });

  test("lists all 20 employees and labels the score basis", async ({ page }) => {
    await openDashboard(page);

    await expect(bodyRows(page)).toHaveCount(20);
    await expect(
      table(page).getByRole("columnheader", { name: "Avg. score (all reviews)" }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Showing 20 of 20 employees");
  });

  test("keeps Pending and No reviews yet visible for a new joiner", async ({ page }) => {
    await openDashboard(page);
    const row = rowFor(page, "Mateo Silva");

    await expect(row.getByText("Pending")).toBeVisible();
    await expect(row.getByRole("cell", { name: "No reviews yet" })).toBeVisible();
    await expect(row.getByText("—")).toHaveCount(4);
    await expect(row).not.toContainText("NaN");
  });

  test("shows Pending with the last review month for an employee with history", async ({
    page,
  }) => {
    await openDashboard(page);
    const row = rowFor(page, "Sven Holmgren");

    await expect(row.getByText("Pending")).toBeVisible();
    await expect(row.getByRole("cell", { name: "Nov 2026" })).toBeVisible();
    await expect(row.getByText("—")).toHaveCount(0);
  });
});

test.describe("search, filters and sorting", () => {
  test("searches by name", async ({ page }) => {
    await openDashboard(page);

    await search(page).fill("amara");

    await expect(bodyRows(page)).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Amara Okafor" })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Showing 1 of 20 employees");
  });

  test("filters by Pending status", async ({ page }) => {
    await openDashboard(page);

    await choose(status(page), "Pending");

    await expect(bodyRows(page)).toHaveCount(3);
    expect((await names(page)).sort()).toEqual(["Mateo Silva", "Nadia Petrov", "Sven Holmgren"]);
  });

  test("combines department, status and search", async ({ page }) => {
    await openDashboard(page);

    await choose(department(page), "Design");
    await expect(bodyRows(page)).toHaveCount(4);
    await search(page).fill("sven");

    await expect(bodyRows(page)).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Sven Holmgren" })).toBeVisible();
  });

  test("sorts by score high to low with unscored employees last", async ({ page }) => {
    await openDashboard(page);

    await choose(sort(page), "Score high to low");

    const order = await names(page);
    expect(order[0]).toBe("Hiro Tanabe");
    expect(order.slice(-2)).toEqual(["Mateo Silva", "Nadia Petrov"]);
  });

  test("sorts by name Z to A", async ({ page }) => {
    await openDashboard(page);

    await choose(sort(page), "Name Z–A");

    expect((await names(page))[0]).toBe("Tessa Whitaker");
  });

  test("shows an empty state for no matches and Clear filters restores all rows", async ({
    page,
  }) => {
    await openDashboard(page);

    await search(page).fill("zzz");

    await expect(page.getByText("No employees match your filters")).toBeVisible();
    await expect(table(page)).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("Showing 0 of 20 employees");

    await page.getByRole("button", { name: "Clear filters" }).last().click();

    await expect(bodyRows(page)).toHaveCount(20);
    await expect(search(page)).toHaveValue("");
  });

  test("changing filters does not change the URL", async ({ page }) => {
    await openDashboard(page);

    await search(page).fill("amara");
    await choose(status(page), "Completed");

    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/manager");
  });
});

test.describe("navigation to an employee", () => {
  test("clicking anywhere in a row opens the employee page and keeps Overview active", async ({
    page,
  }) => {
    await openDashboard(page);

    // A real mouse click in the score cell, away from the name link. The
    // link's ::after overlay receives it, which is what makes the row
    // clickable. (locator.click() would wait forever: the overlay is not
    // inside the cell, so Playwright treats it as an obstruction.)
    const scoreCell = rowFor(page, "Amara Okafor").getByRole("cell").nth(0);
    await scoreCell.scrollIntoViewIfNeeded();
    const cell = await scoreCell.boundingBox();
    if (!cell) throw new Error("Missing cell box");
    await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);

    await expect(page).toHaveURL(/\/manager\/employees\/emp-001$/);
    await expect(page.getByRole("heading", { level: 1, name: "Amara Okafor" })).toBeVisible();
    await expect(page).toHaveTitle("Amara Okafor · Crystal People");
    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Overview" }),
    ).toHaveAttribute("aria-current", "page");

    await page.getByRole("link", { name: "Back to overview" }).click();
    await expect(page).toHaveURL(/\/manager$/);
  });

  test("a row link can be activated from the keyboard", async ({ page }) => {
    await openDashboard(page);
    await search(page).fill("greta");

    await page.getByRole("link", { name: "Greta Novak" }).focus();
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/manager\/employees\/emp-007$/);
    await expect(page.getByRole("heading", { level: 1, name: "Greta Novak" })).toBeVisible();
  });

  // Known limitation: an id outside generateStaticParams is rendered on its
  // first request. Next streams that response with status 200 and the
  // not-found body (plus noindex), and later requests for the same id get a
  // real 404. Forcing a hard 404 on the first request needs
  // `dynamicParams = false`, which the cache-boundary policy forbids.
  //
  // To stay deterministic the test uses an id no earlier run has seen, so the
  // first visit is always the 200 shell and the second is always the 404.
  // Both must show the not-found page and nothing about an employee.
  test("an unknown employee id shows the not-found page, never an employee", async ({
    page,
    expectHttpError,
  }) => {
    const path = `/manager/employees/unknown-${Date.now()}`;
    expectHttpError({ status: 404, url: path });

    for (const visit of [1, 2]) {
      const response = await page.goto(path);
      expect(response?.status(), `visit ${visit}`).toBe(visit === 1 ? 200 : 404);

      await expect(page.getByText("This page could not be found.")).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
      await expect(page.getByRole("heading", { name: "Monthly review history" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Back to overview" })).toHaveCount(0);
    }
  });

  test("tab order runs search, department, status, sort, then the row links", async ({
    page,
  }) => {
    await openDashboard(page);

    await search(page).focus();
    for (const next of [department(page), status(page), sort(page)]) {
      await page.keyboard.press("Tab");
      await expect(next).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Amara Okafor" })).toBeFocused();
  });
});

test.describe("accessibility", () => {
  test("the table has a name, column headers and row headers", async ({ page }) => {
    await openDashboard(page);

    await expect(table(page)).toBeVisible();
    await expect(table(page).getByRole("columnheader")).toHaveCount(7);
    await expect(table(page).getByRole("rowheader")).toHaveCount(20);
  });
});

test.describe("filter controls", () => {
  const clear = (page: Page) => page.getByRole("button", { name: "Clear filters" });

  test("selects show a pointer cursor and every control is at least 40px tall", async ({
    page,
  }) => {
    await openDashboard(page);
    await search(page).fill("a");

    for (const select of [department(page), status(page), sort(page)]) {
      await expect(select).toHaveCSS("cursor", "pointer");
    }
    for (const control of [search(page), department(page), status(page), sort(page), clear(page)]) {
      expect(await heightOf(control)).toBeGreaterThanOrEqual(40);
    }
  });

  test("the pointer cursor shows over the whole of every select trigger, including the chevron", async ({
    page,
  }) => {
    await openDashboard(page);

    for (const select of [department(page), status(page), sort(page)]) {
      await select.scrollIntoViewIfNeeded();
      const box = await select.boundingBox();
      if (!box) throw new Error("Missing select box");
      const points = [
        [box.x + 10, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + box.height / 2],
        [box.x + box.width - 14, box.y + box.height / 2],
        [box.x + box.width / 2, box.y + 2],
        [box.x + box.width / 2, box.y + box.height - 2],
      ];
      for (const [x, y] of points) {
        // The element actually under the pointer, and the cursor it paints.
        const hit = await page.evaluate(
          ([px, py]) => {
            const el = document.elementFromPoint(px, py);
            return { tag: el?.tagName, cursor: el ? getComputedStyle(el).cursor : null };
          },
          [x, y],
        );
        expect(hit, `point ${x},${y}`).toEqual({ tag: "BUTTON", cursor: "pointer" });
      }
    }
  });

  test("the options show a pointer cursor and a subtle hover, and mark the selected one", async ({
    page,
  }) => {
    await openDashboard(page);
    await status(page).click();

    const completed = page.getByRole("option", { name: "Completed", exact: true });
    const pending = page.getByRole("option", { name: "Pending", exact: true });
    for (const option of [completed, pending, page.getByRole("option", { name: "All statuses" })]) {
      await expect(option).toHaveCSS("cursor", "pointer");
      // Layout height: boundingBox() is scaled while the list zooms in.
      expect(await option.evaluate((el) => (el as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(40);
    }

    await pending.hover();
    // accent tint, no heavy border or ring
    await expect(pending).toHaveCSS("background-color", "rgb(236, 233, 252)");
    await expect(pending).toHaveCSS("outline-style", "none");
    await expect(pending).toHaveCSS("box-shadow", "none");

    // Radix sets aria-selected only on the option that is both selected and
    // focused, so the lasting marker is data-state="checked" (plus the check icon).
    await expect(page.getByRole("option", { name: "All statuses" })).toHaveAttribute(
      "data-state",
      "checked",
    );
    await expect(pending).toHaveAttribute("data-state", "unchecked");
    await expect(page.getByRole("option", { name: "All statuses" }).locator("svg")).toBeVisible();
    await expect(pending.locator("svg")).toHaveCount(0);
  });

  test("a real mouse selects an option, closes the list and filters the rows", async ({
    page,
  }) => {
    await openDashboard(page);

    await status(page).click();
    await page.getByRole("option", { name: "Pending", exact: true }).click();

    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(status(page)).toHaveText("Pending");
    await expect(bodyRows(page)).toHaveCount(3);
    await status(page).click();
    await expect(page.getByRole("option", { name: "Pending", exact: true })).toHaveAttribute(
      "data-state",
      "checked",
    );
  });

  test("the keyboard opens, moves, selects and returns focus to the trigger", async ({
    page,
  }) => {
    await openDashboard(page);

    await department(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
    await expect(page.getByRole("option", { name: "All departments" })).toBeFocused();

    // Opened with the keyboard: the focused option shows the indigo bar.
    await expect(page.getByRole("option", { name: "All departments" })).toHaveCSS(
      "box-shadow",
      /rgb\(102, 85, 219\) 3px 0px 0px 0px inset/,
    );
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: "Engineering" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: "Design" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(department(page)).toBeFocused();
    await expect(department(page)).toHaveText("Design");
    await expect(bodyRows(page)).toHaveCount(4);
  });

  test("Escape closes the list without changing the filter and keeps focus on the trigger", async ({
    page,
  }) => {
    await openDashboard(page);

    await sort(page).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");

    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(sort(page)).toBeFocused();
    await expect(sort(page)).toHaveText("Name A–Z");
    await expect((await names(page))[0]).toBe("Amara Okafor");
  });

  test("the keyboard sorts by score", async ({ page }) => {
    await openDashboard(page);

    await sort(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option", { name: "Name A–Z" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: "Name Z–A" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: "Score high to low" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(sort(page)).toHaveText("Score high to low");
    expect((await names(page))[0]).toBe("Hiro Tanabe");
  });

  test("keyboard focus on a trigger shows the focus ring", async ({ page }) => {
    await openDashboard(page);

    await search(page).focus();
    await page.keyboard.press("Tab");

    await expect(department(page)).toBeFocused();
    await expect(department(page)).toHaveCSS("border-top-color", "rgb(102, 85, 219)");
    // A 3px ring around the trigger (its colour is reported as oklab).
    await expect(department(page)).toHaveCSS("box-shadow", /0px 0px 0px 3px/);
  });

  test("the option list stays inside a 375px viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openDashboard(page);
    await department(page).scrollIntoViewIfNeeded();
    await department(page).click();

    const box = await page.getByRole("listbox").boundingBox();
    if (!box) throw new Error("Missing listbox box");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });

  test("Clear filters appears only while a filter is active", async ({ page }) => {
    await openDashboard(page);
    await expect(clear(page)).toHaveCount(0);

    await choose(sort(page), "Name Z–A");
    await expect(clear(page)).toHaveCount(0);

    await choose(status(page), "Pending");
    await expect(clear(page)).toBeVisible();
    await clear(page).click();

    await expect(clear(page)).toHaveCount(0);
    await expect(bodyRows(page)).toHaveCount(20);
    await expect(status(page)).toHaveText("All statuses");
  });

  test.describe("mobile (375px)", () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test("every control is full width and Clear filters has its own row below", async ({
      page,
    }) => {
      await openDashboard(page);
      await search(page).fill("a");

      const card = await page.getByRole("status").locator("xpath=..").boundingBox();
      const boxes = await Promise.all(
        [search(page), department(page), status(page), sort(page), clear(page)].map((c) =>
          c.boundingBox(),
        ),
      );
      if (!card || boxes.some((box) => !box)) throw new Error("Missing boxes");
      const [searchBox, departmentBox, statusBox, sortBox, clearBox] = boxes as NonNullable<
        (typeof boxes)[number]
      >[];

      // Same width for all five, filling the card minus its 16px padding.
      for (const box of [searchBox, departmentBox, statusBox, sortBox, clearBox]) {
        expect(Math.abs(box.width - (card.width - 32))).toBeLessThan(2);
      }
      // Stacked in order, with Clear filters on its own row below Sort by.
      expect(departmentBox.y).toBeGreaterThan(searchBox.y + searchBox.height - 1);
      expect(statusBox.y).toBeGreaterThan(departmentBox.y + departmentBox.height - 1);
      expect(sortBox.y).toBeGreaterThan(statusBox.y + statusBox.height - 1);
      expect(clearBox.y).toBeGreaterThan(sortBox.y + sortBox.height - 1);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  });

  test.describe("tablet (768px) and laptop (1024px)", () => {
    for (const width of [768, 1024]) {
      test.describe(`${width}px`, () => {
        test.use({ viewport: { width, height: 900 } });

        test("search has its own row, selects share equal widths, Clear sits beside Sort at the select's height", async ({
          page,
        }) => {
          await openDashboard(page);
          await search(page).fill("a");

          const searchBox = await search(page).boundingBox();
          const departmentBox = await department(page).boundingBox();
          const statusBox = await status(page).boundingBox();
          const sortBox = await sort(page).boundingBox();
          const clearBox = await clear(page).boundingBox();
          if (!searchBox || !departmentBox || !statusBox || !sortBox || !clearBox) {
            throw new Error("Missing boxes");
          }

          // Search spans the whole row, above the other controls.
          expect(departmentBox.y).toBeGreaterThan(searchBox.y + searchBox.height - 1);
          expect(searchBox.width).toBeGreaterThan(departmentBox.width + statusBox.width);
          // The three grid cells have the same width.
          expect(Math.abs(departmentBox.width - statusBox.width)).toBeLessThan(2);
          expect(Math.abs(sortBox.width - departmentBox.width)).toBeLessThan(2);
          expect(Math.abs(clearBox.width - sortBox.width)).toBeLessThan(2);
          // Clear filters lines up with the Sort select (same top and height),
          // not with the "Sort by" label above it.
          expect(Math.abs(clearBox.y - sortBox.y)).toBeLessThan(2);
          expect(Math.abs(clearBox.height - sortBox.height)).toBeLessThan(2);
          expect(await hasHorizontalOverflow(page)).toBe(false);
        });
      });
    }
  });

  test.describe("desktop (1280px)", () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test("stays a single horizontal row with Clear filters at the end", async ({ page }) => {
      await openDashboard(page);
      await search(page).fill("a");

      const boxes = await Promise.all(
        [search(page), department(page), status(page), sort(page), clear(page)].map((c) =>
          c.boundingBox(),
        ),
      );
      if (boxes.some((box) => !box)) throw new Error("Missing boxes");
      const [first, ...rest] = boxes as NonNullable<(typeof boxes)[number]>[];
      for (const box of rest) expect(Math.abs(box.y + box.height - (first.y + first.height))).toBeLessThan(2);
      const sortBox = boxes[3]!;
      const clearBox = boxes[4]!;
      expect(clearBox.x).toBeGreaterThan(sortBox.x + sortBox.width - 1);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  });
});

test.describe("responsive layout", () => {
  test.describe("mobile (375px)", () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test("fits the page, shows core columns only and keeps controls tall enough", async ({
      page,
    }) => {
      await openDashboard(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      const headers = table(page).getByRole("columnheader");
      await expect(headers.filter({ hasText: "Employee" })).toBeVisible();
      await expect(headers.filter({ hasText: "Avg. score (all reviews)" })).toBeVisible();
      await expect(headers.filter({ hasText: "Status" })).toBeVisible();
      await expect(headers.filter({ hasText: "Last reviewed" })).toBeHidden();
      await expect(headers.filter({ hasText: "Output Quality" })).toBeHidden();

      for (const control of [search(page), department(page), status(page), sort(page)]) {
        expect(await heightOf(control)).toBeGreaterThanOrEqual(40);
      }
    });

    test("keeps the last review visible under the name when its column is hidden", async ({
      page,
    }) => {
      await openDashboard(page);

      await expect(rowFor(page, "Mateo Silva").getByText("Last reviewed: No reviews yet")).toBeVisible();
      await expect(rowFor(page, "Sven Holmgren").getByText("Last reviewed: Nov 2026")).toBeVisible();
      await expect(rowFor(page, "Mateo Silva").getByText("Pending")).toBeVisible();
    });

    test("stacks the KPI cards in two columns and the filters in one", async ({ page }) => {
      await openDashboard(page);

      const total = await page.getByRole("group", { name: "Total employees" }).boundingBox();
      const completed = await page.getByRole("group", { name: "Reviews completed" }).boundingBox();
      const pending = await page.getByRole("group", { name: "Reviews pending" }).boundingBox();
      if (!total || !completed || !pending) throw new Error("Missing KPI boxes");
      expect(Math.abs(total.y - completed.y)).toBeLessThan(2);
      expect(pending.y).toBeGreaterThan(total.y + total.height - 1);

      const searchBox = await search(page).boundingBox();
      const departmentBox = await department(page).boundingBox();
      if (!searchBox || !departmentBox) throw new Error("Missing filter boxes");
      expect(departmentBox.y).toBeGreaterThan(searchBox.y + searchBox.height - 1);
    });

    test("fits the table inside its card, so Status is never clipped", async ({ page }) => {
      await openDashboard(page);

      const scroller = page.locator('[data-slot="table-container"]');
      expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
      const badge = rowFor(page, "Amara Okafor").getByText("Completed");
      await badge.scrollIntoViewIfNeeded();
      const badgeBox = await badge.boundingBox();
      const scrollerBox = await scroller.boundingBox();
      if (!badgeBox || !scrollerBox) throw new Error("Missing boxes");
      expect(badgeBox.x).toBeGreaterThanOrEqual(scrollerBox.x);
      expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(scrollerBox.x + scrollerBox.width);
    });

    test("filtering and the empty state cause no overflow", async ({ page }) => {
      await openDashboard(page);

      await search(page).fill("zzz");
      await expect(page.getByText("No employees match your filters")).toBeVisible();

      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  });

  test.describe("tablet (768px)", () => {
    test.use({ viewport: { width: 768, height: 1024 } });

    test("keeps the core columns and moves Last reviewed under the name", async ({ page }) => {
      await openDashboard(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      const headers = table(page).getByRole("columnheader");
      await expect(headers.filter({ hasText: "Last reviewed" })).toBeHidden();
      await expect(headers.filter({ hasText: "Output Quality" })).toBeHidden();
      await expect(headers.filter({ hasText: "Attendance" })).toBeHidden();
      await expect(headers.filter({ hasText: "Teamwork" })).toBeHidden();
      await expect(rowFor(page, "Mateo Silva").getByText("Last reviewed: No reviews yet")).toBeVisible();
    });

    test("fits the table inside its card without sideways scrolling", async ({ page }) => {
      await openDashboard(page);

      const scroller = page.locator('[data-slot="table-container"]');
      const overflows = await scroller.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(overflows).toBe(false);
    });

    test("puts search on its own row and the selects two per row, all inside the card", async ({
      page,
    }) => {
      await openDashboard(page);

      const searchBox = await search(page).boundingBox();
      const departmentBox = await department(page).boundingBox();
      const statusBox = await status(page).boundingBox();
      const sortBox = await sort(page).boundingBox();
      const card = await page.getByRole("status").locator("xpath=..").boundingBox();
      if (!searchBox || !departmentBox || !statusBox || !sortBox || !card) {
        throw new Error("Missing filter boxes");
      }
      expect(departmentBox.y).toBeGreaterThan(searchBox.y + searchBox.height - 1);
      expect(Math.abs(departmentBox.y - statusBox.y)).toBeLessThan(4);
      expect(sortBox.y).toBeGreaterThan(departmentBox.y + departmentBox.height - 1);
      for (const box of [searchBox, departmentBox, statusBox, sortBox]) {
        expect(box.width).toBeGreaterThan(120);
        expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
      }
    });
  });

  test.describe("laptop (1024px)", () => {
    test.use({ viewport: { width: 1024, height: 800 } });

    test("shows Last reviewed, hides the criterion columns and keeps the filters usable", async ({
      page,
    }) => {
      await openDashboard(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      const headers = table(page).getByRole("columnheader");
      await expect(headers.filter({ hasText: "Last reviewed" })).toBeVisible();
      await expect(headers.filter({ hasText: "Output Quality" })).toBeHidden();
      expect((await search(page).boundingBox())?.width ?? 0).toBeGreaterThan(200);

      const scroller = page.locator('[data-slot="table-container"]');
      expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
    });
  });

  test.describe("desktop (1280px)", () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test("shows every column and four KPI cards in one row", async ({ page }) => {
      await openDashboard(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      await expect(table(page).getByRole("columnheader").filter({ visible: true })).toHaveCount(7);

      const total = await page.getByRole("group", { name: "Total employees" }).boundingBox();
      const average = await page
        .getByRole("group", { name: "Team average (December 2026)" })
        .boundingBox();
      if (!total || !average) throw new Error("Missing KPI boxes");
      expect(Math.abs(total.y - average.y)).toBeLessThan(2);
    });

    test("lays the four filter controls out in one row", async ({ page }) => {
      await openDashboard(page);

      const boxes = await Promise.all(
        [search(page), department(page), status(page), sort(page)].map((c) => c.boundingBox()),
      );
      for (const box of boxes) if (!box) throw new Error("Missing filter box");
      const [first, ...rest] = boxes as NonNullable<(typeof boxes)[number]>[];
      for (const box of rest) expect(Math.abs(box.y - first.y)).toBeLessThan(4);
    });
  });
});

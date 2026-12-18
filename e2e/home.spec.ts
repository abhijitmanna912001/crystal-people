import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { ACCOUNTS, storageStatePath } from "./support/accounts";
import { signInFresh } from "./support/session";

// Routing, application shell and the user menu, against the production build
// and the local Supabase stack. Most tests reuse a signed-in browser state
// created once by auth.setup.ts. Tests that END or REPLACE a session (sign out,
// switching account) sign in separately, because doing that to the shared
// session would log other tests out.
const NOTICE = "Synthetic demo data. Not real people or real performance information.";

const managerState = { storageState: storageStatePath("manager") };
const employeeState = { storageState: storageStatePath("employee") };
const anonymous = { storageState: { cookies: [], origins: [] } };

const managerTrigger = (page: Page) =>
  page.getByRole("button", { name: `User menu: ${ACCOUNTS.manager.name}` });

test.describe("root redirect and login page (signed out)", () => {
  test.use(anonymous);

  test("/ redirects to /login", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL(/\/login$/);
    await expect(page).toHaveTitle("Sign in · Crystal People");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
  });

  test("the login page has a sign-in form and a separate demo form", async ({ page }) => {
    await page.goto("/login");

    await expect(page.locator("form")).toHaveCount(2);
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  });
});

test.describe("root redirect (signed in)", () => {
  test.describe("manager", () => {
    test.use(managerState);
    test("/ goes to /manager", async ({ page }) => {
      await page.goto("/");
      await expect(page).toHaveURL(/\/manager$/);
    });
  });

  test.describe("employee", () => {
    test.use(employeeState);
    test("/ goes to /employee", async ({ page }) => {
      await page.goto("/");
      await expect(page).toHaveURL(/\/employee$/);
    });
  });
});

test.describe("manager shell (desktop)", () => {
  test.use(managerState);

  test("shows the banner above the heading, the sidebar, and no hamburger", async ({ page }) => {
    await page.goto("/manager");

    const banner = page.getByRole("note");
    const heading = page.getByRole("heading", { level: 1, name: "Overview" });
    await expect(banner).toHaveText(NOTICE);
    await expect(heading).toBeVisible();
    const bannerBox = await banner.boundingBox();
    const headingBox = await heading.boundingBox();
    expect(bannerBox && headingBox && bannerBox.y < headingBox.y).toBe(true);

    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeHidden();
    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Overview" }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("the active link has a primary indicator bar, not only a tint", async ({ page }) => {
    await page.goto("/manager");

    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Overview" }),
    ).toHaveCSS("box-shadow", /rgb\(102, 85, 219\) 3px 0px 0px 0px inset/);
  });

  test("shows the signed-in manager, not a fixed demo user", async ({ page }) => {
    await page.goto("/manager");

    await expect(managerTrigger(page)).toBeVisible();
  });
});

test.describe("employee shell (desktop)", () => {
  test.use(employeeState);

  test("marks My Performance active and shows the signed-in employee", async ({ page }) => {
    await page.goto("/employee");

    await expect(page).toHaveTitle("My performance · Crystal People");
    await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "My Performance" }),
    ).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: `User menu: ${ACCOUNTS.employee.name}` }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByText(ACCOUNTS.employee.email)).toBeVisible();
    await expect(menu.getByText("Employee", { exact: true })).toBeVisible();
  });
});

test.describe("mobile drawer (375px)", () => {
  test.use({ ...managerState, viewport: { width: 375, height: 812 } });

  test("hides the sidebar and opens and closes the drawer", async ({ page }) => {
    await page.goto("/manager");

    await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
    await expect(page.getByRole("note")).toBeVisible();

    const trigger = page.getByRole("button", { name: "Open navigation" });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Navigation" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: "Overview" }),
    ).toHaveAttribute("aria-current", "page");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("closes after choosing a link", async ({ page }) => {
    await page.goto("/manager");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Open navigation" }).click();

    const dialog = page.getByRole("dialog", { name: "Navigation" });
    await dialog.getByRole("link", { name: "Overview" }).click();

    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/manager$/);
  });
});

test.describe("user menu: switching account and signing out", () => {
  // Each test signs in on its own (see the note at the top of this file).
  test("the keyboard opens the menu and switches to the employee demo account", async ({
    browser,
    baseURL,
  }) => {
    const { context, page, monitor } = await signInFresh(browser, baseURL ?? "", "manager");
    monitor.tolerateSegmentPrefetchMiss("/employee");
    await page.waitForLoadState("networkidle");

    await managerTrigger(page).focus();
    await page.keyboard.press("Enter");

    const menu = page.getByRole("menu");
    await expect(menu.getByText("Switch demo account")).toBeVisible();
    await expect(menu.getByText("Demo accounts hold synthetic data only.")).toBeVisible();
    const item = menu.getByRole("menuitem", { name: "Employee demo account" });
    await expect(item).toBeFocused();
    // The focused item shows a primary indicator, not only a tint.
    await expect(item).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/employee$/);
    await expect(
      page.getByRole("button", { name: `User menu: ${ACCOUNTS.employee.name}` }),
    ).toBeVisible();
    // The manager area is no longer reachable with the new session.
    await page.goto("/manager");
    await expect(page).toHaveURL(/\/employee$/);
    expect(monitor.problems()).toEqual([]);
    await context.close();
  });

  test("switches back to the manager demo account with the mouse", async ({ browser, baseURL }) => {
    const { context, page, monitor } = await signInFresh(browser, baseURL ?? "", "employee");
    monitor.tolerateSegmentPrefetchMiss("/manager");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: `User menu: ${ACCOUNTS.employee.name}` }).click();
    await page.getByRole("menuitem", { name: "Manager demo account" }).click();

    await expect(page).toHaveURL(/\/manager$/);
    await expect(managerTrigger(page)).toBeVisible();
    expect(monitor.problems()).toEqual([]);
    await context.close();
  });

  test("Sign out ends the session: /login, and protected pages redirect there", async ({
    browser,
    baseURL,
  }) => {
    const { context, page, monitor } = await signInFresh(browser, baseURL ?? "", "manager");
    monitor.tolerateSegmentPrefetchMiss("/login");
    await page.waitForLoadState("networkidle");

    await managerTrigger(page).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
    expect((await context.cookies()).filter((c) => c.name.startsWith("sb-") && c.value)).toEqual([]);

    await page.goto("/manager");
    await expect(page).toHaveURL(/\/login$/);
    expect(monitor.problems()).toEqual([]);
    await context.close();
  });
});

test.describe("user menu interaction", () => {
  test.use(managerState);

  test("menu items show a pointer cursor", async ({ page }) => {
    await page.goto("/manager");
    await managerTrigger(page).click();

    for (const name of ["Employee demo account", "Sign out"]) {
      await expect(page.getByRole("menuitem", { name })).toHaveCSS("cursor", "pointer");
    }
  });

  test("mouse hover gives a subtle tint and no heavy ring", async ({ page }) => {
    await page.goto("/manager");
    await managerTrigger(page).click();
    const item = page.getByRole("menuitem", { name: "Employee demo account" });

    await item.hover();

    // accent tint (#ece9fc), no primary ring or outline
    await expect(item).toHaveCSS("background-color", "rgb(236, 233, 252)");
    await expect(item).toHaveCSS("box-shadow", "none");
    await expect(item).toHaveCSS("outline-style", "none");
  });

  test("keyboard navigation keeps the strong focus ring and moves between items", async ({
    page,
  }) => {
    await page.goto("/manager");
    await managerTrigger(page).focus();
    await page.keyboard.press("Enter");

    const employee = page.getByRole("menuitem", { name: "Employee demo account" });
    const signOut = page.getByRole("menuitem", { name: "Sign out" });

    await expect(employee).toBeFocused();
    await expect(employee).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await page.keyboard.press("ArrowDown");
    await expect(signOut).toBeFocused();
    await expect(signOut).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await expect(employee).toHaveCSS("box-shadow", "none");
  });

  test("hovering after keyboard use drops the ring, and the keyboard brings it back", async ({
    page,
  }) => {
    await page.goto("/manager");
    await managerTrigger(page).focus();
    await page.keyboard.press("Enter");
    const employee = page.getByRole("menuitem", { name: "Employee demo account" });
    await expect(employee).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);

    await employee.hover();
    await expect(employee).toHaveCSS("box-shadow", "none");

    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toHaveCSS(
      "box-shadow",
      /rgb\(102, 85, 219\)/,
    );
  });

  test("Escape closes the menu and returns focus to the trigger", async ({ page }) => {
    await page.goto("/manager");
    await managerTrigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(managerTrigger(page)).toBeFocused();
  });
});

test.describe("user menu design", () => {
  test.use(managerState);

  test("is compact, attached to the trigger and shows the profile hierarchy", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/manager");
    // Measure the trigger first: while the menu is open, Radix hides the rest
    // of the page from the accessibility tree, so getByRole cannot find it.
    const triggerBox = await managerTrigger(page).boundingBox();
    await managerTrigger(page).click();

    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // The menu zooms in from 95%. Measure only once the animation has finished.
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const menuBox = await menu.boundingBox();
    if (!menuBox || !triggerBox) throw new Error("Missing boxes");

    expect(menuBox.width).toBeGreaterThanOrEqual(264);
    expect(menuBox.width).toBeLessThanOrEqual(296);
    expect(menuBox.height).toBeLessThan(400);
    // Sits just under the trigger, right edges aligned.
    expect(menuBox.y - (triggerBox.y + triggerBox.height)).toBeLessThan(12);
    expect(Math.abs(menuBox.x + menuBox.width - (triggerBox.x + triggerBox.width))).toBeLessThan(4);

    await expect(menu.getByText("MH")).toBeVisible();
    await expect(menu.getByText("Marcus Hale")).toBeVisible();
    await expect(menu.getByText("Manager", { exact: true })).toBeVisible();
    await expect(menu.getByText("Head of Operations")).toBeVisible();
    await expect(menu.getByText("marcus.hale@example.com")).toBeVisible();
    await expect(menu.getByText("Switch demo account")).toHaveCSS("text-transform", "uppercase");
    // Type scale: name 16px semibold, role/email 13px, actions 15px.
    await expect(menu.getByText("Marcus Hale")).toHaveCSS("font-size", "16px");
    await expect(menu.getByText("Marcus Hale")).toHaveCSS("font-weight", "600");
    await expect(menu.getByText("Head of Operations")).toHaveCSS("font-size", "13px");
    await expect(menu.getByText("marcus.hale@example.com")).toHaveCSS("font-size", "13px");
    for (const name of ["Employee demo account", "Sign out"]) {
      const item = menu.getByRole("menuitem", { name });
      await expect(item).toHaveCSS("font-size", "15px");
      const itemBox = await item.boundingBox();
      expect(itemBox?.height ?? 0).toBeGreaterThanOrEqual(42);
      expect(itemBox?.height ?? 0).toBeLessThanOrEqual(46);
    }
    // Name is heavier than the secondary lines.
    const nameWeight = await menu
      .getByText("Marcus Hale")
      .evaluate((e) => Number(getComputedStyle(e).fontWeight));
    const roleWeight = await menu
      .getByText("Head of Operations")
      .evaluate((e) => Number(getComputedStyle(e).fontWeight));
    expect(nameWeight).toBeGreaterThan(roleWeight);
  });

  test("offers the other demo account, never the current one", async ({ page }) => {
    await page.goto("/manager");
    await managerTrigger(page).click();

    await expect(page.getByRole("menuitem", { name: "Employee demo account" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Manager demo account" })).toHaveCount(0);
  });

  test("Sign out is neutral at rest and turns destructive on hover only", async ({ page }) => {
    await page.goto("/manager");
    await managerTrigger(page).click();
    const signOut = page.getByRole("menuitem", { name: "Sign out" });

    await expect(signOut).toHaveCSS("color", "rgb(23, 27, 45)");
    await signOut.hover();
    await expect(signOut).toHaveCSS("color", "rgb(180, 35, 24)");
    await expect(signOut).toHaveCSS("box-shadow", "none");
    await expect(signOut).toHaveCSS("outline-style", "none");
  });

  for (const width of [375, 768]) {
    test(`stays inside the viewport at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await page.goto("/manager");
      await managerTrigger(page).click();

      const box = await page.getByRole("menu").boundingBox();
      if (!box) throw new Error("Missing menu box");
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(812);
      await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeInViewport({ ratio: 1 });
    });
  }
});

test.describe("accessibility basics", () => {
  test.use(managerState);

  test("the skip link is first in tab order and moves focus to main", async ({ page }) => {
    await page.goto("/manager");

    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });

  // Tailwind v4 resets buttons to `cursor: default`; globals.css restores the
  // pointer for enabled controls. This guards that base rule on a shell button.
  test("enabled buttons show the pointer cursor", async ({ page }) => {
    await page.goto("/manager");

    await expect(managerTrigger(page)).toHaveCSS("cursor", "pointer");
  });
});

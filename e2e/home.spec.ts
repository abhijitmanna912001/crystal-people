import { expect, test } from "./fixtures";

// Routing and application shell. These run against the production build, so
// real redirects, hydration and responsive CSS are exercised (Vitest cannot do
// any of those).

const NOTICE = "Synthetic demo data. Not real people or real performance information.";

test.describe("root redirect and login page", () => {
  test("/ redirects to /login", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL(/\/login$/);
    await expect(page).toHaveTitle("Sign in · Crystal People");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
  });

  test("the login page has a sign-in form", async ({ page }) => {
    await page.goto("/login");

    await expect(page.locator("form")).toHaveCount(1);
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  });
});

test.describe("manager shell (desktop)", () => {
  test("shows the banner above the heading, the sidebar, and no hamburger", async ({
    page,
  }) => {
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
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", {
        name: "Overview",
      }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("the active link has a primary indicator bar, not only a tint", async ({
    page,
  }) => {
    await page.goto("/manager");

    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", {
        name: "Overview",
      }),
    ).toHaveCSS("box-shadow", /rgb\(102, 85, 219\) 3px 0px 0px 0px inset/);
  });

  test("shows Marcus Hale as the demo user", async ({ page }) => {
    await page.goto("/manager");

    await expect(
      page.getByRole("button", { name: "Demo user menu: Marcus Hale" }),
    ).toBeVisible();
  });
});

test.describe("employee shell (desktop)", () => {
  test("marks My Performance active and shows Amara Okafor as the demo user", async ({
    page,
  }) => {
    await page.goto("/employee");

    await expect(page).toHaveTitle("My performance · Crystal People");
    await expect(
      page.getByRole("heading", { level: 1, name: "My Performance" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Primary" }).getByRole("link", {
        name: "My Performance",
      }),
    ).toHaveAttribute("aria-current", "page");

    const trigger = page.getByRole("button", { name: "Demo user menu: Amara Okafor" });
    await trigger.click();
    await expect(page.getByRole("menu").getByText("Demo user")).toBeVisible();
    await expect(page.getByRole("menu").getByText("amara.okafor@example.com")).toBeVisible();
  });
});

test.describe("mobile drawer (375px)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("hides the sidebar and opens and closes the drawer", async ({ page }) => {
    await page.goto("/manager");

    await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
    await expect(page.getByRole("note")).toBeVisible();

    const trigger = page.getByRole("button", { name: "Open navigation" });
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Navigation" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("navigation", { name: "Mobile" }).getByRole("link", {
        name: "Overview",
      }),
    ).toHaveAttribute("aria-current", "page");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("closes after choosing a link", async ({ page }) => {
    await page.goto("/employee");
    await page.getByRole("button", { name: "Open navigation" }).click();

    const dialog = page.getByRole("dialog", { name: "Navigation" });
    await dialog.getByRole("link", { name: "My Performance" }).click();

    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/employee$/);
  });
});

test.describe("demo user menu", () => {
  test("opens from the keyboard and switches to the employee view", async ({ page }) => {
    await page.goto("/manager");

    await page.getByRole("button", { name: "Demo user menu: Marcus Hale" }).focus();
    await page.keyboard.press("Enter");

    const menu = page.getByRole("menu");
    await expect(menu.getByText("Demo only: switch view")).toBeVisible();

    const employeeItem = menu.getByRole("menuitem", { name: "Employee view" });
    await employeeItem.focus();
    // The focused item shows a primary ring (rgb(102, 85, 219)), not only a tint.
    await expect(employeeItem).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/employee$/);
    await expect(
      page.getByRole("button", { name: "Demo user menu: Amara Okafor" }),
    ).toBeVisible();
  });

  test("switches back to the manager view", async ({ page }) => {
    await page.goto("/employee");

    await page.getByRole("button", { name: "Demo user menu: Amara Okafor" }).click();
    await page.getByRole("menuitem", { name: "Manager view" }).click();

    await expect(page).toHaveURL(/\/manager$/);
  });

  test("Sign out goes to /login", async ({ page }) => {
    await page.goto("/manager");

    await page.getByRole("button", { name: "Demo user menu: Marcus Hale" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
  });
});

test.describe("accessibility basics", () => {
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

    await expect(
      page.getByRole("button", { name: "Demo user menu: Marcus Hale" }),
    ).toHaveCSS("cursor", "pointer");
  });
});

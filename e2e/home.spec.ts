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
    await expect(menu.getByText("Switch view")).toBeVisible();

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

test.describe("demo user menu interaction", () => {
  const trigger = (page: import("@playwright/test").Page) =>
    page.getByRole("button", { name: "Demo user menu: Marcus Hale" });

  test("menu items show a pointer cursor", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).click();

    for (const name of ["Manager view", "Employee view", "Sign out"]) {
      await expect(page.getByRole("menuitem", { name })).toHaveCSS("cursor", "pointer");
    }
  });

  test("mouse hover gives a subtle tint and no heavy ring", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).click();
    const item = page.getByRole("menuitem", { name: "Employee view" });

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
    await trigger(page).focus();
    await page.keyboard.press("Enter");

    const manager = page.getByRole("menuitem", { name: "Manager view" });
    const employee = page.getByRole("menuitem", { name: "Employee view" });
    const signOut = page.getByRole("menuitem", { name: "Sign out" });

    await expect(manager).toBeFocused();
    await expect(manager).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await page.keyboard.press("ArrowDown");
    await expect(employee).toBeFocused();
    await expect(employee).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
    await expect(manager).toHaveCSS("box-shadow", "none");
    await page.keyboard.press("ArrowDown");
    await expect(signOut).toBeFocused();
    await expect(signOut).toHaveCSS("box-shadow", /rgb\(102, 85, 219\)/);
  });

  test("hovering after keyboard use drops the ring, and the keyboard brings it back", async ({
    page,
  }) => {
    await page.goto("/manager");
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Manager view" })).toHaveCSS(
      "box-shadow",
      /rgb\(102, 85, 219\)/,
    );

    const employee = page.getByRole("menuitem", { name: "Employee view" });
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
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(trigger(page)).toBeFocused();
  });

  test("mouse clicks on Manager view, Employee view and Sign out navigate", async ({ page }) => {
    await page.goto("/manager");

    await trigger(page).click();
    await page.getByRole("menuitem", { name: "Employee view" }).click();
    await expect(page).toHaveURL(/\/employee$/);

    await page.getByRole("button", { name: "Demo user menu: Amara Okafor" }).click();
    await page.getByRole("menuitem", { name: "Manager view" }).click();
    await expect(page).toHaveURL(/\/manager$/);

    await trigger(page).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("Enter activates a keyboard-focused item", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    // Wait for the menu to focus its first item before navigating inside it.
    await expect(page.getByRole("menuitem", { name: "Manager view" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Employee view" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();

    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("demo user menu design", () => {
  const trigger = (page: import("@playwright/test").Page, name = "Marcus Hale") =>
    page.getByRole("button", { name: `Demo user menu: ${name}` });

  test("is compact, attached to the trigger and shows the profile hierarchy", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/manager");
    // Measure the trigger first: while the menu is open, Radix hides the rest
    // of the page from the accessibility tree, so getByRole cannot find it.
    const triggerBox = await trigger(page).boundingBox();
    await trigger(page).click();

    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // The menu zooms in from 95%. Measure only once the animation has finished.
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const menuBox = await menu.boundingBox();
    if (!menuBox || !triggerBox) throw new Error("Missing boxes");

    expect(menuBox.width).toBeGreaterThanOrEqual(264);
    expect(menuBox.width).toBeLessThanOrEqual(296);
    expect(menuBox.height).toBeLessThan(360);
    // Sits just under the trigger, right edges aligned.
    expect(menuBox.y - (triggerBox.y + triggerBox.height)).toBeLessThan(12);
    expect(Math.abs(menuBox.x + menuBox.width - (triggerBox.x + triggerBox.width))).toBeLessThan(4);

    await expect(menu.getByText("MH")).toBeVisible();
    await expect(menu.getByText("Marcus Hale")).toBeVisible();
    await expect(menu.getByText("Head of Operations")).toBeVisible();
    await expect(menu.getByText("marcus.hale@example.com")).toBeVisible();
    await expect(menu.getByText("Switch view")).toHaveCSS("text-transform", "uppercase");
    // Type scale: name 16px semibold, role/email 13px, views 15px.
    await expect(menu.getByText("Marcus Hale")).toHaveCSS("font-size", "16px");
    await expect(menu.getByText("Marcus Hale")).toHaveCSS("font-weight", "600");
    await expect(menu.getByText("Head of Operations")).toHaveCSS("font-size", "13px");
    await expect(menu.getByText("marcus.hale@example.com")).toHaveCSS("font-size", "13px");
    await expect(menu.getByText(/Demo only: nobody/)).toHaveCSS("font-size", "13px");
    for (const name of ["Manager view", "Employee view", "Sign out"]) {
      const item = menu.getByRole("menuitem", { name });
      await expect(item).toHaveCSS("font-size", "15px");
      const itemBox = await item.boundingBox();
      expect(itemBox?.height ?? 0).toBeGreaterThanOrEqual(42);
      expect(itemBox?.height ?? 0).toBeLessThanOrEqual(46);
    }
    // Name is heavier and darker than the secondary lines.
    const nameWeight = await menu.getByText("Marcus Hale").evaluate((e) => Number(getComputedStyle(e).fontWeight));
    const roleWeight = await menu.getByText("Head of Operations").evaluate((e) => Number(getComputedStyle(e).fontWeight));
    expect(nameWeight).toBeGreaterThan(roleWeight);
  });

  test("marks the current view and not the other", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).click();
    await expect(page.getByRole("menuitem", { name: "Manager view" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("menuitem", { name: "Employee view" })).not.toHaveAttribute("aria-current");
    await page.keyboard.press("Escape");

    await page.goto("/employee");
    await trigger(page, "Amara Okafor").click();
    await expect(page.getByRole("menuitem", { name: "Employee view" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("menuitem", { name: "Manager view" })).not.toHaveAttribute("aria-current");
  });

  test("Sign out is neutral at rest and turns destructive on hover only", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).click();
    const signOut = page.getByRole("menuitem", { name: "Sign out" });

    await expect(signOut).toHaveCSS("color", "rgb(23, 27, 45)");
    await signOut.hover();
    await expect(signOut).toHaveCSS("color", "rgb(180, 35, 24)");
    await expect(signOut).toHaveCSS("box-shadow", "none");
    await expect(signOut).toHaveCSS("outline-style", "none");
  });

  test("keyboard focus shows the indigo bar on a tinted surface", async ({ page }) => {
    await page.goto("/manager");
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    const manager = page.getByRole("menuitem", { name: "Manager view" });
    await expect(manager).toBeFocused();

    await expect(manager).toHaveCSS("box-shadow", /rgb\(102, 85, 219\) 3px 0px 0px 0px inset/);
    await expect(manager).toHaveCSS("background-color", "rgb(236, 233, 252)");
  });

  for (const width of [375, 768]) {
    test(`stays inside the viewport at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await page.goto("/manager");
      await trigger(page).click();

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

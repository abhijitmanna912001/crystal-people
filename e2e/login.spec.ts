import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// The login screen is UI only: it validates input and explains that real
// sign-in is not built yet. These tests run against the production build.

const BRAND_LINE = "Lightweight employee performance management.";
const DEMO_NOTICE_TEXT = /Demo only\. Real sign-in isn't available yet/;

// Wait until the client has hydrated, so a click is never handled by the
// browser's native form behaviour instead of React.
async function openLogin(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
}

async function hasHorizontalOverflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test.describe("login screen", () => {
  test("renders the heading, labelled fields and demo hint", async ({ page }) => {
    await openLogin(page);

    await expect(page).toHaveTitle("Sign in · Crystal People");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back" })).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("This is a demo. The form does not sign anyone in.")).toBeVisible();
    await expect(page.getByRole("note")).toContainText("Synthetic demo data");
  });

  test("an empty submit shows errors, focuses email and leaves the URL alone", async ({
    page,
  }) => {
    await openLogin(page);

    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText("Enter your email address.")).toBeVisible();
    await expect(page.getByText("Enter your password.")).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toBeFocused();
    await expect(page.getByLabel("Email", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Email", { exact: true })).toHaveAccessibleDescription("Enter your email address.");
    await expect(page.getByText(DEMO_NOTICE_TEXT)).toBeHidden();
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/login");
  });

  test("an invalid email gets its own message, which clears when fixed", async ({ page }) => {
    await openLogin(page);

    await page.getByLabel("Email", { exact: true }).fill("not-an-email");
    await page.getByLabel("Password", { exact: true }).fill("secret");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toBeFocused();

    await page.getByLabel("Email", { exact: true }).fill("marcus.hale@example.com");
    await expect(page.getByText("Enter a valid email address.")).toBeHidden();
  });

  test("the password toggle works from the keyboard and never submits", async ({ page }) => {
    await openLogin(page);
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("hunter2");

    await page.keyboard.press("Tab");
    const toggle = page.getByRole("button", { name: "Show password" });
    await expect(toggle).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("hunter2");
    await expect(page.getByRole("button", { name: "Hide password" })).toBeFocused();

    await page.keyboard.press("Space");
    await expect(password).toHaveAttribute("type", "password");

    // Toggling must not trigger validation.
    await expect(page.getByText("Enter your email address.")).toBeHidden();
  });

  test("tab order is email, password, toggle, Sign in, Manager, Employee", async ({ page }) => {
    await openLogin(page);

    const order = [
      page.getByLabel("Email", { exact: true }),
      page.getByLabel("Password", { exact: true }),
      page.getByRole("button", { name: "Show password" }),
      page.getByRole("button", { name: "Sign in" }),
      page.getByRole("link", { name: "Continue as Manager" }),
      page.getByRole("link", { name: "Continue as Employee" }),
    ];
    for (const target of order) {
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
    }
  });

  test("submitting with Enter shows the demo notice and sends nothing", async ({ page }) => {
    await openLogin(page);

    const requests: { method: string; url: string; body: string | null }[] = [];
    page.on("request", (request) => {
      requests.push({
        method: request.method(),
        url: request.url(),
        body: request.postData(),
      });
    });

    await page.getByLabel("Email", { exact: true }).fill("marcus.hale@example.com");
    await page.getByLabel("Password", { exact: true }).fill("super-secret-pw");
    await page.getByLabel("Password", { exact: true }).press("Enter");

    await expect(page.getByRole("status")).toContainText(DEMO_NOTICE_TEXT);
    await expect(page).toHaveURL(/\/login$/);
    expect(page.url()).not.toContain("super-secret-pw");
    expect(page.url()).not.toContain("?");

    // Give any stray request a moment to appear before asserting.
    await page.waitForTimeout(300);
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
    expect(requests.filter((r) => /\/(api|auth)\b|supabase/i.test(r.url))).toEqual([]);
    expect(
      requests.filter(
        (r) => r.url.includes("super-secret-pw") || r.body?.includes("super-secret-pw"),
      ),
    ).toEqual([]);

    // Not persisted either.
    const stored = await page.evaluate(() => ({
      local: JSON.stringify(localStorage),
      session: JSON.stringify(sessionStorage),
      cookie: document.cookie,
    }));
    expect(JSON.stringify(stored)).not.toContain("super-secret-pw");
    expect(stored.cookie).toBe("");
  });

  test("Continue as Manager navigates to /manager", async ({ page }) => {
    await openLogin(page);

    await page.getByRole("link", { name: "Continue as Manager" }).click();

    await expect(page).toHaveURL(/\/manager$/);
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  });

  test("Continue as Employee navigates to /employee", async ({ page }) => {
    await openLogin(page);

    await page.getByRole("link", { name: "Continue as Employee" }).click();

    await expect(page).toHaveURL(/\/employee$/);
    await expect(page.getByRole("heading", { level: 1, name: "My Performance" })).toBeVisible();
  });

  test("the demo links are plain links outside the form", async ({ page }) => {
    await openLogin(page);

    await expect(page.locator("form a")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Continue as Manager" })).toHaveAttribute(
      "href",
      "/manager",
    );
    await expect(page.getByRole("link", { name: "Continue as Employee" })).toHaveAttribute(
      "href",
      "/employee",
    );
  });
});

test.describe("responsive layout", () => {
  // Same check at every width: the demo links stay stacked, inside the card,
  // full width and at least 44px tall (guards against flex sizing regressions).
  for (const width of [375, 768, 1280]) {
    test.describe(`demo links at ${width}px`, () => {
      test.use({ viewport: { width, height: 900 } });

      test("are full-width, tall enough and inside the card", async ({ page }) => {
        await openLogin(page);

        const card = await page
          .getByRole("region", { name: "Welcome back" })
          .boundingBox();
        const manager = await page.getByRole("link", { name: "Continue as Manager" }).boundingBox();
        const employee = await page
          .getByRole("link", { name: "Continue as Employee" })
          .boundingBox();
        if (!card || !manager || !employee) throw new Error("Missing layout boxes");

        for (const box of [manager, employee]) {
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(card.x);
          expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
        }
        expect(employee.y).toBeGreaterThan(manager.y + manager.height - 1);
      });
    });
  }

  test.describe("mobile (375px)", () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test("fits without horizontal scrolling and hides the brand panel", async ({ page }) => {
      await openLogin(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Continue as Manager" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Continue as Employee" })).toBeVisible();
      await expect(page.getByText(BRAND_LINE)).toBeHidden();
      // The brand shows once, in the card (the panel copy is hidden).
      await expect(
        page.getByText("Crystal People", { exact: true }).filter({ visible: true }),
      ).toHaveCount(1);
    });

    test("stacks the demo links", async ({ page }) => {
      await openLogin(page);

      const manager = await page.getByRole("link", { name: "Continue as Manager" }).boundingBox();
      const employee = await page
        .getByRole("link", { name: "Continue as Employee" })
        .boundingBox();
      expect(manager && employee && employee.y > manager.y + manager.height - 1).toBe(true);
    });

    test("errors do not cause overflow", async ({ page }) => {
      await openLogin(page);

      await page.getByRole("button", { name: "Sign in" }).click();

      await expect(page.getByText("Enter your email address.")).toBeVisible();
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  });

  test.describe("tablet (768px)", () => {
    test.use({ viewport: { width: 768, height: 1024 } });

    test("is a single centered column", async ({ page }) => {
      await openLogin(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      await expect(page.getByText(BRAND_LINE)).toBeHidden();
    });
  });

  test.describe("desktop (1280px)", () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test("shows the brand panel beside the card", async ({ page }) => {
      await openLogin(page);

      expect(await hasHorizontalOverflow(page)).toBe(false);
      const panelText = page.getByText(BRAND_LINE);
      await expect(panelText).toBeVisible();

      const panel = await panelText.boundingBox();
      const heading = await page
        .getByRole("heading", { level: 1, name: "Welcome back" })
        .boundingBox();
      expect(panel && heading && panel.x < heading.x).toBe(true);
    });
  });
});

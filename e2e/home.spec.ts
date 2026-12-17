import { expect, test } from "./fixtures";

// Smoke test for the Phase 0 placeholder homepage. It proves that the
// production build starts, serves the page, and renders the shadcn button
// with our design tokens. It is replaced by real flows from Phase 2 on.
test.describe("homepage", () => {
  test("loads and shows the Crystal People preview", async ({ page }) => {
    const response = await page.goto("/");

    expect(response?.ok(), "homepage responds with a 2xx status").toBe(true);
    await expect(page).toHaveTitle("Crystal People");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    await expect(
      page.getByRole("heading", { level: 1, name: "Crystal People" }),
    ).toBeVisible();
    await expect(
      page.getByText("Foundation scaffold. Design tokens and Inter font preview."),
    ).toBeVisible();

    // Preview content: success badge and tabular score.
    await expect(page.getByText("On track")).toBeVisible();
    await expect(page.getByText("4.2")).toBeVisible();
  });

  test("shows accessible primary and outline buttons", async ({ page }) => {
    await page.goto("/");

    const primary = page.getByRole("button", { name: "Primary" });
    const outline = page.getByRole("button", { name: "Outline" });

    await expect(primary).toBeVisible();
    await expect(primary).toBeEnabled();
    await expect(outline).toBeVisible();
    await expect(outline).toBeEnabled();

    // Variants are exposed through data attributes by the shadcn Button.
    await expect(primary).toHaveAttribute("data-variant", "default");
    await expect(outline).toHaveAttribute("data-variant", "outline");
  });

  // Tailwind v4 resets buttons to `cursor: default`; globals.css restores the
  // pointer for enabled controls. This guards that base rule.
  test("enabled buttons show the pointer cursor", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("button", { name: "Primary" })).toHaveCSS(
      "cursor",
      "pointer",
    );
    await expect(page.getByRole("button", { name: "Outline" })).toHaveCSS(
      "cursor",
      "pointer",
    );
  });

  test("buttons are reachable with the keyboard in reading order", async ({
    page,
  }) => {
    await page.goto("/");

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Primary" })).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Outline" })).toBeFocused();
  });
});

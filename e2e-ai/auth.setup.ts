import { expect, test as setup } from "@playwright/test";
import { ACCOUNTS, DEMO_PASSWORD, storagePath } from "./support/accounts";

// Signs the three seeded accounts in through the real login form, once per run.
// Everything else reuses the saved state, which keeps the run well under the
// local auth rate limit (30 sign-ins per 5 minutes per IP).
const TARGETS = [
  ["manager", "/manager"],
  ["employee", "/employee"],
  ["otherEmployee", "/employee"],
] as const;
for (const [key, landing] of TARGETS) {
  setup(`sign in as ${key}`, async ({ page }) => {
    await page.goto("/login");
    await page.waitForLoadState("networkidle"); // hydrated, so React handles the submit
    await page.getByLabel("Email").fill(ACCOUNTS[key].email);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${landing}$`));
    await page.context().storageState({ path: storagePath(key) });
  });
}

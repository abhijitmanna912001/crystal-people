import { test as setup, expect } from "@playwright/test";

import { ACCOUNTS, DEMO_PASSWORD, storageStatePath, type AccountKey } from "./support/accounts";

// Signs each seeded account in through the real login form once and saves the
// browser state. Specs reuse it instead of signing in again, which keeps the
// run under the local auth rate limit (30 sign-ins per 5 minutes per IP).
const TARGETS: ReadonlyArray<[AccountKey, string]> = [
  ["manager", "/manager"],
  ["employee", "/employee"],
  ["otherEmployee", "/employee"],
];

for (const [key, landing] of TARGETS) {
  setup(`sign in as ${key}`, async ({ page }) => {
    await page.goto("/login");
    await page.waitForLoadState("networkidle"); // hydrated, so React handles the submit
    await page.getByLabel("Email").fill(ACCOUNTS[key].email);
    await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${landing}$`));
    await page.context().storageState({ path: storageStatePath(key) });
  });
}

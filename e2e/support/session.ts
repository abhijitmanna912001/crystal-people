import type { Browser, BrowserContext, Page } from "@playwright/test";

import { monitorBrowserErrors, type BrowserErrorMonitor } from "../fixtures";

import { ACCOUNTS, DEMO_PASSWORD, type AccountKey } from "./accounts";

export type FreshSession = {
  context: BrowserContext;
  page: Page;
  monitor: BrowserErrorMonitor;
};

/**
 * A new browser context watched by the same error monitor as `page`. Pass a
 * `storageState` (a path from accounts.ts, or state held in memory) to start
 * already signed in.
 */
export async function newWatchedContext(
  browser: Browser,
  baseURL: string,
  storageState?: NonNullable<Parameters<Browser["newContext"]>[0]>["storageState"],
): Promise<FreshSession> {
  const context = await browser.newContext({ baseURL, storageState });
  const monitor = monitorBrowserErrors(context, new URL(baseURL).origin);
  const page = await context.newPage();
  return { context, page, monitor };
}

/**
 * Signs in through the real login form in a brand-new context, so the session
 * belongs to this test alone. Use it for anything that ends or replaces a
 * session (sign out, switching account): doing that to the shared
 * storageState session would log other tests out.
 *
 * Each call is one sign-in against the local auth rate limit (30 per 5 minutes
 * per IP), so use it sparingly.
 */
export async function signInFresh(
  browser: Browser,
  baseURL: string,
  account: AccountKey,
): Promise<FreshSession> {
  const session = await newWatchedContext(browser, baseURL);
  const { page } = session;
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email", { exact: true }).fill(ACCOUNTS[account].email);
  await page.getByLabel("Password", { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(account === "manager" ? "**/manager" : "**/employee");
  return session;
}

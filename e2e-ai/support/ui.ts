import { expect, type Locator, type Page } from "@playwright/test";
import { ageRuns, clearInsights, removeAddedReviews } from "./db";
import { mock } from "./mock";

export const managerUrl = (employee: string) => `/manager/employees/${employee}`;
export const panel = (page: Page): Locator => page.getByRole("region", { name: "AI performance insights" });
/** Whitespace collapsed the way the app does, so a stored review can be compared with what the page shows. */
export const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLong = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const monthShort = (month: string) => `${MONTHS[Number(month.slice(5)) - 1].slice(0, 3)} ${month.slice(0, 4)}`;
/** "December 18, 2026" in UTC, as the application writes approval dates. */
export const longDateUtc = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z"));

/** The state every test starts from: no insights or runs, no added reviews, a quiet mocked provider. */
export async function resetWorld(): Promise<void> {
  clearInsights();
  removeAddedReviews();
  await mock.reset();
  await mock.slow(1500);
}
/** The cooldown has passed (and a run no longer looks recent), without waiting. */
export const letCooldownPass = () => ageRuns(120);

/** Opens the page and waits until the insight panel is there and the page is interactive. */
export async function openManagerPage(page: Page, employee: string): Promise<void> {
  await page.goto(managerUrl(employee));
  await panel(page).waitFor();
  await page.waitForLoadState("networkidle"); // hydrated, so clicks reach React
}
export async function openEmployeePage(page: Page): Promise<void> {
  await page.goto("/employee");
  await panel(page).waitFor();
  await page.waitForLoadState("networkidle");
}
/** Clicks Generate, confirms a replacement if asked, and waits for the outcome message. Returns the message. */
export async function generateViaUi(page: Page, options: { confirmReplace?: boolean } = {}): Promise<string> {
  await panel(page).getByRole("button", { name: /^Generate (insights|again)$/ }).click();
  if (options.confirmReplace) {
    await page.getByRole("alertdialog", { name: "Replace the current draft?" }).getByRole("button", { name: "Replace draft" }).click();
  }
  const outcome = panel(page).getByRole("status").filter({ hasText: /Draft created|No new insight/ }).or(panel(page).getByRole("alert"));
  await expect(outcome.first()).toBeVisible({ timeout: 60_000 });
  return collapse((await outcome.first().textContent()) ?? "");
}
/** Edits an existing review through the real form (so the staleness trigger and every guard run). */
export async function editReviewViaForm(page: Page, employee: string, month: string, feedback: string): Promise<void> {
  await page.goto(`/manager/employees/${employee}/review/${month}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
  await page.getByRole("textbox", { name: "Manager feedback" }).fill(feedback);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: /updated\./ })).toBeVisible();
}

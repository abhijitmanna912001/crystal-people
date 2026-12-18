import { expect, type Page } from "@playwright/test";

/**
 * Creates a review through the real form, as whoever the page is signed in as
 * (a manager). Waits for the save confirmation, so the review exists when it
 * returns.
 */
export async function createReviewViaForm(
  page: Page,
  employeeId: string,
  month: string,
  scores: [number, number, number],
  feedback: string,
): Promise<void> {
  await page.goto(`/manager/employees/${employeeId}/review/${month}`);
  await page.waitForLoadState("networkidle"); // hydrated, so clicks reach React
  const names = ["Output Quality", "Attendance", "Teamwork"];
  for (const [index, name] of names.entries()) {
    await page.getByRole("radiogroup", { name }).getByText(String(scores[index]), { exact: true }).click();
  }
  await page.getByRole("textbox", { name: "Manager feedback" }).fill(feedback);
  await page.getByRole("button", { name: "Create review" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Review for .* created\./ })).toBeVisible();
}

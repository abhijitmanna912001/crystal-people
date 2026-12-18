import { expect, test } from "../e2e/fixtures";
import { storagePath } from "./support/accounts";
import { approve, generate } from "./support/api";
import { ageRuns, assertBaseline, count, editReviewQuietly, employeeUuid, insights, insightStatus, MANAGER_ID, restoreReview, reviewOf, sql, type ReviewSnapshot } from "./support/db";
import { mock } from "./support/mock";
import { generateViaUi, letCooldownPass, openManagerPage, panel, resetWorld } from "./support/ui";

// THE COST AND SAFETY RULES OF GENERATION, as a manager meets them in the browser,
// each one checked three ways: what the page says and allows, what the API answers,
// and what the database and the mocked provider recorded (the provider's call
// count is the real measure of cost).
//
// Every test starts from an empty world. Time is never slept through: a cooldown
// or a stale run is made old by moving the run's timestamp (the only way to
// "wait" 60 or 180 seconds), and a live countdown is observed by polling.
const AMARA = employeeUuid(1);
const SVEN = employeeUuid(19);
const MATEO = employeeUuid(13);
const generateButton = (page: import("@playwright/test").Page, name: string | RegExp = /^Generate (insights|again)$/) => panel(page).getByRole("button", { name });
const hint = (page: import("@playwright/test").Page) => panel(page).getByTestId("generate-hint");

test.use({ storageState: storagePath("manager") });
const edited: ReviewSnapshot[] = [];
test.beforeEach(resetWorld);
test.afterEach(() => {
  for (const review of edited.splice(0)) restoreReview(review);
});
test.afterAll(async () => {
  await resetWorld();
  assertBaseline("after the generation controls");
});
/** A review changes through the same path the application uses, so every insight for the employee goes stale. */
function changeReview(employee: string, month = "2026-06") {
  const before = reviewOf(employee, month);
  edited.push(before);
  editReviewQuietly(before.id);
}

test.describe("the minimum-review requirement", () => {
  test("with no review, or one, generating is not offered, and the API refuses without calling the model", async ({ page }) => {
    await openManagerPage(page, MATEO);
    await expect(generateButton(page, "Generate insights")).toBeDisabled();
    await expect(hint(page)).toHaveText("Needs at least 2 saved reviews. This employee has 0.");
    const none = await generate(MATEO);
    expect(none.status).toBe(422);
    expect(none.body.error).toBe("insufficient_history");

    sql(`insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
         values ('${MATEO}', '2026-12-01', 3, 3, 3, 'The only review so far.', '${MANAGER_ID}');`);
    await page.reload();
    await panel(page).waitFor();
    await expect(hint(page)).toHaveText("Needs at least 2 saved reviews. This employee has 1.");
    await expect(generateButton(page, "Generate insights")).toBeDisabled();
    expect((await generate(MATEO)).status).toBe(422);

    expect(await mock.calls()).toBe(0);
    expect(count("ai_insight_generations")).toBe(0);
    expect(count("ai_insights")).toBe(0);
  });
});

test.describe("the cache", () => {
  test("the same reviews give the same insight with no provider call, no run and nothing counted", async ({ page }) => {
    await openManagerPage(page, AMARA);
    expect(await generateViaUi(page)).toContain("Draft created");
    expect(await mock.calls()).toBe(1);
    const [draft] = insights(AMARA);

    // Asked again through the API: the existing draft comes back.
    const again = await generate(AMARA);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ insightId: draft.id, cached: true });
    // The page does not offer it at all.
    await page.reload();
    await panel(page).waitFor();
    await expect(generateButton(page, "Generate again")).toBeDisabled();
    await expect(hint(page)).toContainText("Nothing to generate");

    // Approved insights are cached too.
    expect((await approve(draft.id)).status).toBe(200);
    const approved = await generate(AMARA);
    expect(approved.body).toMatchObject({ insightId: draft.id, cached: true });

    expect(await mock.calls()).toBe(1);
    expect(count("ai_insight_generations")).toBe(1);
    expect(insights(AMARA)).toHaveLength(1);
  });
});

test.describe("the cooldown", () => {
  test("counts down live, refuses the API meanwhile with the wait, and opens again when it ends", async ({ page }) => {
    await openManagerPage(page, AMARA);
    await generateViaUi(page);
    changeReview(AMARA); // the draft is now stale, so a new run would be allowed but for the cooldown
    ageRuns(50); // 10 seconds of the 60 remain
    await page.reload();
    await panel(page).waitFor();

    await expect(generateButton(page)).toBeDisabled();
    const seconds = async () => Number(/in (\d+) seconds?/.exec((await hint(page).textContent()) ?? "")?.[1] ?? NaN);
    const first = await seconds();
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(10);

    // The API refuses too, and says how long.
    const refused = await generate(AMARA);
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ error: "rate_limited", reason: "cooldown" });
    expect(Number(refused.headers.get("retry-after"))).toBe(refused.body.retryAfterSeconds);
    expect(refused.body.retryAfterSeconds as number).toBeLessThanOrEqual(10);
    expect(await mock.calls()).toBe(1);

    // It counts down on its own (polled, not slept), then the button comes back.
    await expect.poll(seconds, { timeout: 8000 }).toBeLessThan(first);
    await expect(generateButton(page)).toBeEnabled({ timeout: 15_000 });
    await expect(hint(page)).not.toContainText("can be generated in");
    // A stale draft is waiting, so using it asks first rather than replacing it silently.
    await generateButton(page).click();
    await expect(page.getByRole("alertdialog", { name: "Replace the current draft?" })).toBeVisible();
    expect(await mock.calls()).toBe(1);
  });

  test("a failed attempt uses the cooldown too", async ({ page }) => {
    await mock.queue("refusal");
    await openManagerPage(page, AMARA);
    const message = await generateViaUi(page);
    expect(message).toContain("The AI could not produce a usable insight this time.");
    expect(sql("select status || ':' || error_code from public.ai_insight_generations;")).toBe("failed:model_refusal");
    const refused = await generate(AMARA);
    expect(refused.status).toBe(429);
    expect(refused.body.reason).toBe("cooldown");
    await page.reload();
    await panel(page).waitFor();
    await expect(panel(page).getByTestId("generation-failed")).toContainText("The last attempt failed. The AI's answer did not pass the automatic checks. It counts towards today's limit.");
    await expect(generateButton(page, "Generate insights")).toBeDisabled();
    await expect(hint(page)).toContainText("can be generated in");
    expect(await mock.calls()).toBe(1);
  });
});

test.describe("the daily cap", () => {
  test("the thirtieth generation is allowed, the next is refused everywhere, and the provider is called once", async ({ page }) => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, input_tokens, output_tokens, provider_requests, created_at)
         select '${SVEN}', '${MANAGER_ID}', 'failed', 'http_5xx', 100, 0, 1, now() - ((10 + g) || ' minutes')::interval from generate_series(1, 29) g;`);
    await openManagerPage(page, AMARA);
    await expect(panel(page).getByTestId("generation-usage")).toContainText("Generation usage: 29 of 30 today");
    expect(await generateViaUi(page)).toContain("Draft created");
    expect(count("ai_insight_generations", `requested_by = '${MANAGER_ID}'`)).toBe(30);
    expect(await mock.calls()).toBe(1);

    // Another employee's reviews changed too: a run would be allowed by every rule except the cap.
    changeReview(AMARA);
    ageRuns(120);
    await page.reload();
    await panel(page).waitFor();
    await expect(generateButton(page)).toBeDisabled();
    await expect(hint(page)).toContainText("You have used all 30 of today's generations.");
    const usage = panel(page).getByTestId("generation-usage");
    await usage.locator("summary").click();
    await expect(usage).toContainText("30 of 30 (0 left, 29 failed)");

    const refused = await generate(AMARA);
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ error: "rate_limited", reason: "daily_cap" });
    expect((await generate(SVEN)).body.reason).toBe("daily_cap");
    expect(await mock.calls()).toBe(1);
    expect(count("ai_insight_generations")).toBe(30);
  });

  test("runs older than 24 hours do not count", async ({ page }) => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at)
         select '${SVEN}', '${MANAGER_ID}', 'failed', 'http_5xx', now() - interval '25 hours' - (g || ' minutes')::interval from generate_series(1, 40) g;`);
    await openManagerPage(page, AMARA);
    await expect(panel(page).getByTestId("generation-usage")).toContainText("Generation usage: 0 of 30 today");
    expect(await generateViaUi(page)).toContain("Draft created");
  });
});

test.describe("a generation already in progress", () => {
  test("is shown to a second visitor, refused by the API, and the page follows it to the end", async ({ page, context }) => {
    await mock.queue("slow");
    await mock.slow(5000);
    await openManagerPage(page, AMARA);
    await generateButton(page).click();
    await expect.poll(() => count("ai_insight_generations", "status = 'running'")).toBe(1);

    // Another tab, opened while it runs.
    const other = await context.newPage();
    await openManagerPage(other, AMARA);
    await expect(panel(other).getByTestId("generation-running")).toContainText("is being generated");
    await expect(generateButton(other, /Generating/)).toBeDisabled();
    // The API says so too, without another provider call.
    const refused = await generate(AMARA);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("generation_in_progress");
    expect(await mock.calls()).toBe(1);

    // It finishes: the first tab says so, and the second follows without a reload.
    await expect(panel(page).getByRole("status").filter({ hasText: "Draft created" })).toBeVisible({ timeout: 30_000 });
    await expect(other.getByRole("form", { name: "Edit the AI-generated draft" })).toBeVisible({ timeout: 20_000 });
    await expect(panel(other).getByTestId("generation-running")).toHaveCount(0);
    expect(count("ai_insight_generations", "status = 'succeeded'")).toBe(1);
    expect(insights(AMARA)).toHaveLength(1);
    await other.close();
  });

  test("a run stuck for 170 seconds is still treated as running; one past 180 is not, and is recovered", async ({ page }) => {
    sql(`insert into public.ai_insight_generations (employee_id, requested_by, created_at) values ('${AMARA}', '${MANAGER_ID}', now() - interval '170 seconds');`);
    await openManagerPage(page, AMARA);
    await expect(panel(page).getByTestId("generation-running")).toBeVisible();
    await expect(generateButton(page, /Generating/)).toBeDisabled();
    expect((await generate(AMARA)).status).toBe(409);
    expect(count("ai_insight_generations", "status = 'running'")).toBe(1);
    expect(await mock.calls()).toBe(0);

    // Now it is old enough to be presumed dead.
    ageRuns(30);
    await page.reload();
    await panel(page).waitFor();
    await expect(panel(page).getByTestId("generation-running")).toHaveCount(0);
    await expect(panel(page).getByTestId("generation-failed")).toContainText("did not finish");
    await expect(generateButton(page, "Generate insights")).toBeEnabled();
    expect(await generateViaUi(page)).toContain("Draft created");
    // The dead run was closed, the new one saved, and both counted.
    expect(sql("select string_agg(status || ':' || coalesce(error_code, '-'), ',' order by created_at) from public.ai_insight_generations;")).toBe("failed:run_abandoned,succeeded:-");
    expect(await mock.calls()).toBe(1);
  });
});

test.describe("duplicate submissions", () => {
  test("a double click makes one request, one run and one provider call", async ({ page }) => {
    await openManagerPage(page, AMARA);
    await generateButton(page).dblclick();
    await expect(panel(page).getByRole("status").filter({ hasText: "Draft created" })).toBeVisible({ timeout: 30_000 });
    expect(await mock.calls()).toBe(1);
    expect(count("ai_insight_generations")).toBe(1);
    expect(insights(AMARA)).toHaveLength(1);
  });

  test("two tabs clicking at the same moment: exactly one generation, the other is told one is under way", async ({ page, context }) => {
    await mock.queue("slow");
    await mock.slow(3000);
    const other = await context.newPage();
    await openManagerPage(page, AMARA);
    await openManagerPage(other, AMARA);
    await Promise.all([generateButton(page).click(), generateButton(other).click()]);
    const outcomes = [panel(page), panel(other)].map((p) => p.getByRole("status").filter({ hasText: "Draft created" }).or(p.getByRole("alert").filter({ hasText: "already being generated" })));
    await Promise.all(outcomes.map((o) => expect(o.first()).toBeVisible({ timeout: 40_000 })));
    const texts = await Promise.all(outcomes.map(async (o) => (await o.first().textContent()) ?? ""));
    expect(texts.filter((t) => t.includes("Draft created"))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("already being generated"))).toHaveLength(1);
    expect(await mock.calls()).toBe(1);
    expect(count("ai_insight_generations")).toBe(1);
    expect(insights(AMARA)).toHaveLength(1);
    await other.close();
  });
});

test.describe("replacing an out-of-date draft", () => {
  test("asks first, keeps unsaved edits on cancel, keeps the draft when generation fails, and replaces it only on success", async ({ page }) => {
    await openManagerPage(page, AMARA);
    await generateViaUi(page);
    const [first] = insights(AMARA);
    changeReview(AMARA);
    letCooldownPass();
    await page.reload();
    await panel(page).waitFor();
    await page.waitForLoadState("networkidle");
    await expect(panel(page).getByTestId("insight-status")).toContainText("out of date");

    // Unsaved edits, then ask to generate again: a warning, and the edits are named.
    const summary = panel(page).getByLabel("Summary");
    await summary.fill("UNSAVED-EDIT that has not been saved.");
    await generateButton(page, "Generate again").click();
    const dialog = page.getByRole("alertdialog", { name: "Replace the current draft?" });
    await expect(dialog).toContainText("You have edits that are not saved. They will be lost.");
    await expect(dialog).toContainText("can not be brought back");
    await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();

    await test.step("cancelling preserves the draft, the edits and the provider's call count", async () => {
      await dialog.getByRole("button", { name: "Keep editing" }).click();
      await expect(dialog).toBeHidden();
      await expect(summary).toHaveValue("UNSAVED-EDIT that has not been saved.");
      expect(await mock.calls()).toBe(1);
      expect(count("ai_insight_generations")).toBe(1);
      expect(insightStatus(first.id)).toBe("draft");
    });

    await test.step("a failed regeneration preserves the existing draft and the edits, and counts as an attempt", async () => {
      await mock.queue("refusal");
      await generateButton(page, "Generate again").click();
      await dialog.getByRole("button", { name: "Replace draft" }).click();
      await expect(panel(page).getByRole("alert").filter({ hasText: "The AI could not produce a usable insight this time." })).toBeVisible({ timeout: 30_000 });
      await expect(dialog).toBeHidden();
      await expect(summary).toHaveValue("UNSAVED-EDIT that has not been saved.");
      expect(insights(AMARA).map((r) => `${r.id === first.id}:${r.status}`)).toEqual(["true:draft"]);
      expect(sql("select string_agg(status::text, ',' order by created_at) from public.ai_insight_generations;")).toBe("succeeded,failed");
      expect(await mock.calls()).toBe(2);
    });

    await test.step("a successful replacement swaps in the new draft, and only then are the old edits gone", async () => {
      letCooldownPass();
      await page.reload();
      await panel(page).waitFor();
      await page.waitForLoadState("networkidle");
      await panel(page).getByLabel("Summary").fill("UNSAVED-EDIT again.");
      await generateButton(page, "Generate again").click();
      await expect(page.getByRole("alertdialog")).toContainText("You have edits that are not saved.");
      await page.getByRole("button", { name: "Replace draft" }).click();
      await expect(panel(page).getByRole("status").filter({ hasText: "Draft created" })).toBeVisible({ timeout: 30_000 });

      const rows = insights(AMARA);
      expect(rows.map((r) => r.status)).toEqual(["superseded", "draft"]);
      expect(rows[0].id).toBe(first.id);
      const created = rows[1];
      await expect(panel(page).getByLabel("Summary")).toHaveValue((created.content as { summary: string }).summary);
      await expect(panel(page).getByLabel("Summary")).not.toHaveValue(/UNSAVED-EDIT/);
      await expect(panel(page).getByTestId("insight-status")).toHaveText("AI draft · not approved");
      expect(created.stale).toBe(false);
      expect(await mock.calls()).toBe(3);
      // The new draft saw the changed review, and can now be approved.
      expect(JSON.stringify((await mock.requests())[2].body)).toContain("Edited later.");
      await expect(panel(page).getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
    });
  });

  test("with no unsaved edits there is no unsaved-edit warning, and an approved insight that is already out of date is named as hidden from the employee", async ({ page }) => {
    await openManagerPage(page, AMARA);
    await generateViaUi(page);
    const [draft] = insights(AMARA);
    // Approve it, then change a review: the approved insight is out of date, so the employee already sees nothing.
    expect((await approve(draft.id)).status).toBe(200);
    changeReview(AMARA);
    letCooldownPass();
    await page.reload();
    await panel(page).waitFor();
    // Approved and stale: there is no draft to replace, so no dialog and the request goes ahead.
    expect(await generateViaUi(page)).toContain("Draft created");
    expect(insights(AMARA).map((r) => r.status)).toEqual(["approved", "draft"]);
    // Now there is a current draft over a stale approved insight: reviews change again, then the dialog explains it.
    changeReview(AMARA, "2026-07");
    letCooldownPass();
    await page.reload();
    await panel(page).waitFor();
    await page.waitForLoadState("networkidle");
    await generateButton(page, "Generate again").click();
    const dialog = page.getByRole("alertdialog", { name: "Replace the current draft?" });
    await expect(dialog.getByTestId("unsaved-warning")).toHaveCount(0);
    await expect(dialog).toContainText("is out of date and is already hidden from the employee");
  });
});

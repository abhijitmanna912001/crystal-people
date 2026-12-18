import { expect, test } from "../e2e/fixtures";
import { newWatchedContext } from "../e2e/support/session";
import { storagePath } from "./support/accounts";
import { approvalOf, assertBaseline, count, employeeUuid, generatedContent, insights, insightStatus, MANAGER_ID, reviewOf, restoreReview, sql } from "./support/db";
import { mock } from "./support/mock";
import { collapse, editReviewViaForm, generateViaUi, letCooldownPass, longDateUtc, monthShort, openEmployeePage, openManagerPage, panel, resetWorld } from "./support/ui";

// THE MANAGER'S WHOLE JOURNEY, in a real browser, against the real Edge Function
// and a mocked OpenAI, on Amara Okafor (emp-001, 12 synthetic reviews).
//
// The tests run in order and build on each other (that is the point: one story),
// so a failure early on skips what depends on it. The shared state is the
// database; each test says what it expects to find there.
const AMARA = employeeUuid(1);
const MARCH = "2026-03";

test.describe.configure({ mode: "serial" });
test.use({ storageState: storagePath("manager") });
test.beforeAll(resetWorld);
let original: ReturnType<typeof reviewOf> | null = null;
test.afterAll(async () => {
  // Put the one review the story edits back exactly, then clear everything it made.
  if (original) restoreReview(original);
  await resetWorld();
  assertBaseline("after the manager journey");
});
let rejectedId = "";
let firstApprovedId = "";
let draftId = "";

test("the page starts empty: nothing generated, and generating is possible", async ({ page }) => {
  await openManagerPage(page, AMARA);
  await expect(panel(page).getByText("No insight has been generated for this employee yet.")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Generate insights" })).toBeEnabled();
  expect(await mock.calls()).toBe(0);
  expect(count("ai_insight_generations")).toBe(0);
});

test("generating calls the mocked provider once and shows a draft: summary, strengths, improvement areas and goals", async ({ page }) => {
  await openManagerPage(page, AMARA);
  expect(await generateViaUi(page)).toContain("Draft created");

  // The provider was called exactly once, with review data only.
  const requests = await mock.requests();
  expect(requests).toHaveLength(1);
  expect(requests[0].hasBearer).toBe(true);
  expect(requests[0].body).toMatchObject({ store: false });
  const sent = JSON.stringify(requests[0].body);
  for (const identifying of ["Amara", "Okafor", "okafor", "example.com", AMARA, MANAGER_ID, "Marcus", "Hale"]) expect(sent, identifying).not.toContain(identifying);

  // The database holds one draft, made by the manager, from one successful run.
  const [draft] = insights(AMARA);
  expect(insights(AMARA)).toHaveLength(1);
  expect(draft.status).toBe("draft");
  expect(draft.stale).toBe(false);
  draftId = draft.id;
  expect(sql(`select created_by from public.ai_insights where id = '${draftId}';`)).toBe(MANAGER_ID);
  expect(sql("select status || ':' || (provider_requests::text) || ':' || (input_tokens is not null)::text from public.ai_insight_generations;")).toBe("succeeded:1:true");

  // The page shows exactly what was stored, in all four sections, labelled as an unapproved draft.
  const content = draft.content as { summary: string; strengths: unknown[]; improvementAreas: unknown[]; nextMonthGoals: unknown[] };
  await expect(panel(page).getByTestId("insight-status")).toHaveText("AI draft · not approved");
  await expect(panel(page).getByLabel("Summary")).toHaveValue(content.summary);
  await expect(panel(page).getByRole("heading", { name: /^Strengths/ })).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: /^Improvement areas/ })).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: /^Goals for next month/ })).toBeVisible();
  await expect(panel(page).getByTestId("item-editor")).toHaveCount(content.strengths.length + content.improvementAreas.length + content.nextMonthGoals.length);
  await expect(panel(page).getByText("This is an AI-generated draft and has not been approved. The employee can not see it.")).toBeVisible();
  // Based on all twelve synthetic reviews.
  await expect(panel(page).getByText("Based on 12 saved reviews, January 2026 to December 2026.")).toBeVisible();
});

test("every piece of evidence opens to the real source review", async ({ page }) => {
  await openManagerPage(page, AMARA);
  const [draft] = insights(AMARA);
  const content = draft.content as { strengths: Array<{ evidence: Array<{ month: string; field: string; quote: string | null }> }> };
  const evidence = panel(page).getByTestId("evidence");
  expect(await evidence.count()).toBeGreaterThan(0);

  // Strength 1, first reference: month, field, the original feedback with the relied-on words marked.
  const ref = content.strengths[0].evidence[0];
  const review = reviewOf(AMARA, ref.month);
  const first = evidence.first();
  await expect(first).toContainText(monthShort(ref.month));
  await expect(first).toContainText("Manager feedback");
  await first.locator("summary").click();
  await expect(first.locator("blockquote")).toContainText(collapse(review.feedback).slice(0, 60));
  await expect(first.locator("mark")).toHaveText(ref.quote as string);
  // Everything marked is really in the review.
  expect(collapse(review.feedback)).toContain(ref.quote as string);

  // Every reference, in order, points at a month and field that exist.
  const all = content.strengths.flatMap((s) => s.evidence);
  expect(all.length).toBeGreaterThan(0);
  for (const e of all) expect(reviewOf(AMARA, e.month).feedback).toBeTruthy();

  // "Open the review" goes to that month's review page and back again.
  await first.getByRole("link", { name: `Open the ${monthShort(ref.month)} review` }).click();
  await expect(page).toHaveURL(new RegExp(`/review/${ref.month}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Edit review" })).toBeVisible();
  await page.goBack();
  await expect(panel(page).getByTestId("item-editor").first()).toBeVisible();
});

test("an invalid edit is refused with a reason and nothing is stored", async ({ page }) => {
  await openManagerPage(page, AMARA);
  const before = insights(AMARA)[0].content;
  await panel(page).getByLabel("Summary").fill("She scored 5/5 on everything.");
  await panel(page).getByRole("button", { name: "Save draft" }).click();
  await expect(panel(page).getByRole("alert").filter({ hasText: "Fix the highlighted problems before continuing." })).toBeVisible();
  await expect(panel(page).getByRole("alert").filter({ hasText: "Do not state a score or rating as a number." })).toBeVisible();
  expect(insights(AMARA)[0].content).toEqual(before);
});

test("editing and saving changes the wording, keeps the evidence, and keeps the model's original output", async ({ page }) => {
  await openManagerPage(page, AMARA);
  const before = insights(AMARA)[0].content as { summary: string; strengths: Array<{ title: string; evidence: unknown[] }> };
  const original = generatedContent(draftId) as typeof before;
  const newSummary = "A careful summary written by the manager.";
  await panel(page).getByLabel("Summary").fill(newSummary);
  await panel(page).getByLabel("Title").first().fill("A strength in the manager's words");
  await expect(panel(page).getByText("You have unsaved changes.")).toBeVisible();
  await panel(page).getByRole("button", { name: "Save draft" }).click();
  await expect(panel(page).getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
  await expect(panel(page).getByText("No unsaved changes.")).toBeVisible();

  // After a reload the page shows the saved wording.
  await page.reload();
  await expect(panel(page).getByLabel("Summary")).toHaveValue(newSummary);
  await expect(panel(page).getByLabel("Title").first()).toHaveValue("A strength in the manager's words");

  const stored = insights(AMARA)[0].content as typeof before;
  expect(stored.summary).toBe(newSummary);
  expect(stored.strengths[0].title).toBe("A strength in the manager's words");
  expect(stored.strengths.map((s) => s.evidence)).toEqual(before.strengths.map((s) => s.evidence));
  // The model's own output is untouched, and still the original wording.
  expect(generatedContent(draftId).summary).toBe(original.summary);
  expect(original.summary).not.toBe(newSummary);
  expect(insightStatus(draftId)).toBe("draft");
});

test("rejecting a draft needs a confirmation, ends it, and the employee never sees it", async ({ page, browser, baseURL }) => {
  await openManagerPage(page, AMARA);
  await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Reject this draft?" });
  await expect(dialog).toBeVisible();
  // Cancelling changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(insightStatus(draftId)).toBe("draft");
  await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
  await dialog.getByRole("button", { name: "Yes, reject" }).click();
  await expect(panel(page).getByText(/This draft was rejected/)).toBeVisible();
  await expect(panel(page).getByTestId("insight-status")).toHaveText("Rejected draft");
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  rejectedId = draftId;
  expect(insightStatus(rejectedId)).toBe("rejected");
  expect(sql(`select approved_by is null from public.ai_insights where id = '${rejectedId}';`)).toBe("t");

  // The employee sees nothing at all.
  const employee = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
  try {
    await openEmployeePage(employee.page);
    await expect(panel(employee.page).getByText("No insight has been shared with you yet.")).toBeVisible();
    expect(await employee.page.content()).not.toContain("A careful summary written by the manager.");
    expect(employee.monitor.problems()).toEqual([]);
  } finally {
    await employee.context.close();
  }
});

test("a rejected draft is not reused: generating again makes a new draft", async ({ page }) => {
  letCooldownPass();
  await openManagerPage(page, AMARA);
  await expect(panel(page).getByRole("button", { name: "Generate again" })).toBeEnabled();
  expect(await generateViaUi(page)).toContain("Draft created");
  expect(await mock.calls()).toBe(2);
  const rows = insights(AMARA);
  expect(rows.map((r) => r.status)).toEqual(["rejected", "draft"]);
  draftId = rows[1].id;
  expect(draftId).not.toBe(rejectedId);
  await expect(panel(page).getByTestId("insight-status")).toHaveText("AI draft · not approved");
});

test("approving asks for confirmation, then shows a read-only insight with the approver and the date", async ({ page }) => {
  await openManagerPage(page, AMARA);
  await panel(page).getByLabel("Summary").fill("FIRST-APPROVED summary approved by the manager.");
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Approve this insight?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Your unsaved edits are saved as part of approving.");
  // Cancel first: still a draft, edits not saved.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(insightStatus(draftId)).toBe("draft");
  expect((insights(AMARA)[1].content as { summary: string }).summary).not.toContain("FIRST-APPROVED");
  // Now approve.
  await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
  await dialog.getByRole("button", { name: "Yes, approve" }).click();
  await expect(panel(page).getByTestId("approval-note")).toBeVisible();

  // Read-only: no editor, no text boxes, no edit controls.
  await expect(panel(page).getByRole("form", { name: "Edit the AI-generated draft" })).toHaveCount(0);
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  for (const name of ["Save draft", "Approve", "Reject"]) await expect(panel(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(panel(page).getByText("FIRST-APPROVED summary approved by the manager.")).toBeVisible();

  // Who approved it, and when: the page agrees with the database.
  const approval = approvalOf(draftId);
  expect(approval.by).toBe(MANAGER_ID);
  await expect(panel(page).getByTestId("approval-note")).toContainText(`Approved on ${longDateUtc(approval.atIso!)} by Marcus Hale.`);
  // The date is the database's own clock: within a minute of now, not something the browser sent.
  expect(Math.abs(Date.parse(approval.atIso!) - Date.now())).toBeLessThan(60_000);
  firstApprovedId = draftId;

  // The same page, reloaded, is still read-only.
  await page.reload();
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  await expect(panel(page).getByTestId("insight-status")).toHaveText("Approved");
});

test("the employee sees the approved insight; the manager sees the page's generate button off (nothing has changed)", async ({ page, browser, baseURL }) => {
  await openManagerPage(page, AMARA);
  await expect(panel(page).getByRole("button", { name: "Generate again" })).toBeDisabled();
  const employee = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
  try {
    await openEmployeePage(employee.page);
    await expect(employee.page.getByTestId("my-insight")).toContainText("FIRST-APPROVED summary approved by the manager.");
    await expect(employee.page.getByTestId("my-insight-label")).toHaveText("AI-assisted · Manager-approved");
    expect(employee.monitor.problems()).toEqual([]);
  } finally {
    await employee.context.close();
  }
});

test("after a review changes, a new insight is generated and approved, and the earlier one is superseded", async ({ page, browser, baseURL }) => {
  // The manager changes a review through the real form.
  original = reviewOf(AMARA, MARCH);
  await editReviewViaForm(page, AMARA, MARCH, "SECOND-ROUND feedback written after the first insight was approved.");
  await openManagerPage(page, AMARA);
  await expect(panel(page).getByTestId("insight-status")).toHaveText("Approved · out of date");
  await expect(panel(page).getByTestId("approval-note")).toContainText("no longer shown to the employee");

  // The employee already sees nothing.
  const employee = await newWatchedContext(browser, baseURL ?? "", storagePath("employee"));
  try {
    await openEmployeePage(employee.page);
    await expect(panel(employee.page).getByText("No insight has been shared with you yet.")).toBeVisible();
    expect(await employee.page.content()).not.toContain("FIRST-APPROVED");

    // Generate again: the cooldown has to have passed (the run is old enough), then a new draft appears.
    letCooldownPass();
    await page.reload();
    await panel(page).waitFor();
    await page.waitForLoadState("networkidle");
    expect(await generateViaUi(page)).toContain("Draft created");
    expect(await mock.calls()).toBe(3);
    // The new run saw the changed review.
    expect(JSON.stringify((await mock.requests())[2].body)).toContain("SECOND-ROUND");
    await expect(panel(page).getByTestId("insight-status")).toHaveText("AI draft · not approved");
    // The employee still sees nothing: a draft is not shared, and the old approval is stale.
    await employee.page.reload();
    await expect(panel(employee.page).getByText("No insight has been shared with you yet.")).toBeVisible();

    // Edit, approve.
    await panel(page).getByLabel("Summary").fill("SECOND-APPROVED summary after the review changed.");
    await panel(page).getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByRole("alertdialog", { name: "Approve this insight?" }).getByRole("button", { name: "Yes, approve" }).click();
    await expect(panel(page).getByTestId("approval-note")).toBeVisible();

    // The earlier approval is superseded, in the database and in what people see.
    expect(insightStatus(firstApprovedId)).toBe("superseded");
    const approved = insights(AMARA).filter((r) => r.status === "approved");
    expect(approved).toHaveLength(1);
    expect((approved[0].content as { summary: string }).summary).toBe("SECOND-APPROVED summary after the review changed.");
    await expect(panel(page).getByText("SECOND-APPROVED summary after the review changed.")).toBeVisible();
    // (Visible text, not page.content(): the first load's data stays in the document as script text.)
    await expect(panel(page)).not.toContainText("FIRST-APPROVED");

    await employee.page.reload();
    await expect(employee.page.getByTestId("my-insight")).toContainText("SECOND-APPROVED");
    expect(await employee.page.content()).not.toContain("FIRST-APPROVED");
    expect(employee.monitor.problems()).toEqual([]);
  } finally {
    await employee.context.close();
  }
});

test("the story leaves exactly the rows it should: one approved, one superseded, one rejected, three runs", async () => {
  expect(insights(AMARA).map((r) => r.status).sort()).toEqual(["approved", "rejected", "superseded"]);
  expect(count("ai_insight_generations")).toBe(3);
  expect(count("ai_insight_generations", "status = 'succeeded'")).toBe(3);
});

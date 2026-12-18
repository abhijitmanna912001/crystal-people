import { expect, test } from "../e2e/fixtures";
import { newWatchedContext } from "../e2e/support/session";
import { storagePath } from "./support/accounts";
import { approve, generate, patchInsight, reject, rest, setSummary } from "./support/api";
import { approvalOf, assertBaseline, editReviewQuietly, employeeUuid, insights, insightStatus, restoreReview, reviewOf, seedDraft } from "./support/db";
import { collapse, letCooldownPass, longDateUtc, monthShort, openEmployeePage, panel, resetWorld } from "./support/ui";

// THE EMPLOYEE'S SIDE. Insights are made the way they really are (the Edge
// Function with a mocked OpenAI, then the manager's PostgREST edits), and every
// step looks at the employee's real page in a real browser, and at the database.
// One story, in order. Amara (emp-001) is the signed-in employee under test;
// Bastian (emp-002) is the other employee with a login.
const AMARA = employeeUuid(1);
const BASTIAN = employeeUuid(2);
const NONE = "No insight has been shared with you yet.";

test.describe.configure({ mode: "serial" });
test.use({ storageState: storagePath("employee") });
let edited: ReturnType<typeof reviewOf> | null = null;
test.beforeAll(resetWorld);
test.afterAll(async () => {
  if (edited) restoreReview(edited);
  await resetWorld();
  assertBaseline("after the employee workflow");
});

/** A fresh draft for an employee, from the real function; the wording is replaced with a marker so a page can be searched for it. */
async function draftWith(employee: string, marker: string): Promise<string> {
  letCooldownPass();
  const made = await generate(employee);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = made.body.insightId as string;
  const [row] = insights(employee).filter((r) => r.id === id);
  expect((await setSummary(id, row.content, marker)).status).toBe(200);
  return id;
}
const showsNothing = async (page: import("@playwright/test").Page, absent: string[]) => {
  await openEmployeePage(page);
  await expect(panel(page).getByText(NONE)).toBeVisible();
  await expect(page.getByTestId("my-insight")).toHaveCount(0);
  const html = await page.content();
  for (const marker of absent) expect(html, `the page must not contain ${marker}`).not.toContain(marker);
};
let draftOne = "";
let visibleOne = "";
let visibleTwo = "";

test("a draft is not shown to the employee it is about", async ({ page }) => {
  draftOne = await draftWith(AMARA, "DRAFT-ONE wording nobody has approved.");
  expect(insightStatus(draftOne)).toBe("draft");
  await showsNothing(page, ["DRAFT-ONE"]);
});

test("a rejected insight is not shown", async ({ page }) => {
  expect((await reject(draftOne)).status).toBe(200);
  expect(insightStatus(draftOne)).toBe("rejected");
  await showsNothing(page, ["DRAFT-ONE"]);
});

test("the employee sees their own approved, current insight: labelled, dated, with every section", async ({ page }) => {
  visibleOne = await draftWith(AMARA, "VISIBLE-ONE summary that the manager approved.");
  expect((await approve(visibleOne)).status).toBe(200);
  await openEmployeePage(page);
  const insight = page.getByTestId("my-insight");
  await expect(insight).toContainText("VISIBLE-ONE summary that the manager approved.");
  await expect(page.getByTestId("my-insight-label")).toHaveText("AI-assisted · Manager-approved");
  await expect(insight).toContainText(`Approved on ${longDateUtc(approvalOf(visibleOne).atIso!)}`);
  for (const heading of ["Summary", "Strengths", "Improvement areas", "Goals for next month"]) await expect(insight.getByRole("heading", { name: heading })).toBeVisible();
  // What the database holds is what the page shows.
  const content = insights(AMARA).find((r) => r.id === visibleOne)!.content as { strengths: Array<{ title: string }>; improvementAreas: Array<{ title: string }>; nextMonthGoals: Array<{ goal: string }> };
  for (const item of content.strengths) await expect(insight).toContainText(item.title);
  for (const item of content.improvementAreas) await expect(insight).toContainText(item.title);
  for (const item of content.nextMonthGoals) await expect(insight).toContainText(item.goal);
  // Read-only, no links, nothing internal.
  await expect(insight.locator("a, form, button, textarea, input")).toHaveCount(0);
  const html = await page.content();
  for (const hidden of [visibleOne, draftOne, "created_by", "approved_by", "generation_id", "Marcus"]) expect(html, hidden).not.toContain(hidden);
  // Drafts and rejected insights stay invisible even now that an approved one exists.
  expect(html).not.toContain("DRAFT-ONE");
});

test("another employee sees nothing of it, and each sees only their own", async ({ browser, baseURL, page }) => {
  const bastian = await newWatchedContext(browser, baseURL ?? "", storagePath("otherEmployee"));
  try {
    await showsNothing(bastian.page, ["VISIBLE-ONE"]);
    // Bastian gets his own, approved.
    const id = await draftWith(BASTIAN, "BASTIAN-ONE summary for Bastian only.");
    expect((await approve(id)).status).toBe(200);
    await bastian.page.reload();
    await expect(bastian.page.getByTestId("my-insight")).toContainText("BASTIAN-ONE");
    expect(await bastian.page.content()).not.toContain("VISIBLE-ONE");
    // Amara still sees hers, and not his.
    await openEmployeePage(page);
    await expect(page.getByTestId("my-insight")).toContainText("VISIBLE-ONE");
    expect(await page.content()).not.toContain("BASTIAN-ONE");
    // The API says the same: asking for the other's insight by id returns nothing.
    expect((await rest<unknown[]>(`ai_insights?id=eq.${id}&select=id`, "employee")).body).toEqual([]);
    expect((await rest<unknown[]>(`ai_insights?id=eq.${visibleOne}&select=id`, "otherEmployee")).body).toEqual([]);
    expect((await rest<unknown[]>(`ai_insights?employee_id=eq.${BASTIAN}&select=id`, "employee")).body).toEqual([]);
    expect(bastian.monitor.problems()).toEqual([]);
  } finally {
    await bastian.context.close();
  }
});

test("when a review changes, the insight disappears from the employee's page, and the other employee is unaffected", async ({ page, browser, baseURL }) => {
  edited = reviewOf(AMARA, "2026-06");
  editReviewQuietly(edited.id);
  expect(insights(AMARA).find((r) => r.id === visibleOne)?.stale).toBe(true);
  await showsNothing(page, ["VISIBLE-ONE"]);
  const bastian = await newWatchedContext(browser, baseURL ?? "", storagePath("otherEmployee"));
  try {
    await openEmployeePage(bastian.page);
    await expect(bastian.page.getByTestId("my-insight")).toContainText("BASTIAN-ONE");
  } finally {
    await bastian.context.close();
  }
});

test("a new draft for the changed reviews is still not shown until it is approved", async ({ page }) => {
  const id = await draftWith(AMARA, "DRAFT-TWO wording for the changed reviews.");
  expect(insightStatus(id)).toBe("draft");
  await showsNothing(page, ["DRAFT-TWO", "VISIBLE-ONE"]);
  visibleTwo = id;
});

test("once the new insight is approved the employee sees it, and only it: the old one is superseded", async ({ page }) => {
  const [row] = insights(AMARA).filter((r) => r.id === visibleTwo);
  expect((await setSummary(visibleTwo, row.content, "VISIBLE-TWO summary for the changed reviews.")).status).toBe(200);
  expect((await approve(visibleTwo)).status).toBe(200);
  expect(insightStatus(visibleOne)).toBe("superseded");
  await openEmployeePage(page);
  await expect(page.getByTestId("my-insight")).toContainText("VISIBLE-TWO");
  const html = await page.content();
  for (const gone of ["VISIBLE-ONE", "DRAFT-ONE", "DRAFT-TWO"]) expect(html, gone).not.toContain(gone);
  // Superseded and rejected rows exist, but the employee can not read them through the API either.
  const visible = (await rest<Array<{ id: string }>>("ai_insights?select=id", "employee")).body;
  expect(visible.map((r) => r.id)).toEqual([visibleTwo]);
  expect(insights(AMARA).map((r) => r.status).sort()).toEqual(["approved", "rejected", "superseded"]);
});

test("evidence shows the correct source review: the right month, field, words and score, for every reference", async ({ page }) => {
  // The mocked model only quotes feedback, so this insight is built with the same function the
  // Edge Function uses, from content that cites feedback and each of the three scores.
  const quote = (month: string) => collapse(reviewOf(AMARA, month).feedback).split(/(?<=\.)\s/)[0];
  const feedback = (month: string) => ({ month, field: "feedback", quote: quote(month) });
  const score = (month: string, field: string) => ({ month, field, quote: null });
  const id = seedDraft(AMARA, {
    summary: "EVIDENCE-CHECK summary.",
    strengths: [
      { title: "Steady start", detail: "The year began steadily.", evidence: [feedback("2026-01"), score("2026-03", "attendance")] },
      { title: "Good teamwork", detail: "Colleagues were supported.", evidence: [score("2026-06", "teamwork"), feedback("2026-09")] },
    ],
    improvementAreas: [{ title: "Planning", detail: "Plan work earlier.", evidence: [score("2026-09", "output_quality")] }],
    nextMonthGoals: [
      { goal: "Share a plan each week.", rationale: "It makes priorities clear.", successMeasure: "A plan is shared every week.", evidence: [feedback("2026-12")] },
      { goal: "Check commitments early.", rationale: "It avoids late changes.", successMeasure: "No late changes are raised.", evidence: [score("2026-12", "attendance"), score("2026-02", "teamwork")] },
    ],
  });
  expect((await approve(id)).status).toBe(200);
  expect(insightStatus(visibleTwo)).toBe("superseded");

  await openEmployeePage(page);
  const content = insights(AMARA).find((r) => r.id === id)!.content as Record<string, Array<{ evidence: Array<{ month: string; field: string; quote: string | null }> }>>;
  const refs = [...content.strengths, ...content.improvementAreas, ...content.nextMonthGoals].flatMap((item) => item.evidence);
  const elements = page.getByTestId("my-insight").getByTestId("evidence");
  await expect(elements).toHaveCount(refs.length);
  const labels: Record<string, string> = { output_quality: "Output Quality", attendance: "Attendance", teamwork: "Teamwork", feedback: "Manager feedback" };
  for (const [index, ref] of refs.entries()) {
    const element = elements.nth(index);
    const review = reviewOf(AMARA, ref.month);
    await expect(element.locator("summary")).toContainText(monthShort(ref.month));
    await expect(element.locator("summary")).toContainText(labels[ref.field]);
    await element.locator("summary").click();
    if (ref.field === "feedback") {
      await expect(element.locator("blockquote")).toHaveText(collapse(review.feedback));
      await expect(element.locator("mark")).toHaveText(ref.quote!);
    } else {
      const value = { output_quality: review.quality, attendance: review.attendance, teamwork: review.teamwork }[ref.field as "attendance"];
      await expect(element).toContainText(`Original score, ${monthShort(ref.month)}: ${labels[ref.field]} ${value} of 5`);
    }
  }
});

test("through the API, an employee can not read drafts, other people's insights, or who approved anything", async () => {
  // A draft next to a current approved insight can only be made directly (the function would reuse the approved one).
  const approved = insights(AMARA).find((r) => r.status === "approved")!;
  const draft = seedDraft(AMARA, { ...approved.content, summary: "HIDDEN-DRAFT wording." });
  expect(insightStatus(draft)).toBe("draft");
  expect((await rest<unknown[]>(`ai_insights?id=eq.${draft}&select=id`, "employee")).body).toEqual([]);
  expect((await patchInsight(draft, { status: "approved" }, "employee")).body).toEqual([]);
  expect(insightStatus(draft)).toBe("draft");
  const list = (await rest<Array<{ id: string }>>("ai_insights?select=id", "employee")).body;
  expect(list).toHaveLength(1);
  for (const column of ["created_by", "approved_by", "generation_id", "source_review_hash", "*"]) {
    const reply = await rest<{ code?: string }>(`ai_insights?select=${encodeURIComponent(column)}`, "employee");
    expect(reply.status, column).toBe(403);
    expect(reply.body.code, column).toBe("42501");
  }
});

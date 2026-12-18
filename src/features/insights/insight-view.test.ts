// @vitest-environment node
import { describe, expect, it } from "vitest";

import { INJECTION_FEEDBACK, REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { Review } from "@/types/performance";

import { buildInsightView, FIELD_LABELS } from "./insight-view";
import type { InsightRow } from "./queries";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

/** The synthetic shared fixture reviews, as the app's own Review type. */
function appReviews(overrides: Partial<Record<string, string>> = {}): Review[] {
  return REVIEWS.map((review, index) => ({
    id: `d0000000-0000-4000-8000-00000000000${index}`,
    employeeId: EMPLOYEE_ID,
    month: review.month as Review["month"],
    scores: {
      outputQuality: review.output_quality as 1 | 2 | 3 | 4 | 5,
      attendance: review.attendance as 1 | 2 | 3 | 4 | 5,
      teamwork: review.teamwork as 1 | 2 | 3 | 4 | 5,
    },
    feedback: overrides[review.month] ?? review.feedback,
  }));
}

function row(overrides: Partial<InsightRow> = {}): InsightRow {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    employeeId: EMPLOYEE_ID,
    status: "draft",
    content: validContent() as unknown as InsightRow["content"],
    sourceReviewCount: 4,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: null,
    createdAt: "2026-12-18T12:00:00+00:00",
    ...overrides,
  };
}

function build(r: InsightRow = row(), reviews: Review[] = appReviews()) {
  const result = buildInsightView(r, EMPLOYEE_ID, reviews);
  if (!result.ok) throw new Error(`expected a view, got ${result.problem}`);
  return result.view;
}

describe("the view of a valid insight", () => {
  it("carries the text, the status, the period and the review count", () => {
    const view = build();
    expect(view).toMatchObject({
      id: "66666666-6666-4666-8666-666666666666",
      status: "draft",
      stale: false,
      period: "January 2026 to April 2026",
      reviewCount: 4,
    });
    expect(view.summary).toBe(validContent().summary);
    expect(view.strengths.map((s) => s.title)).toEqual(["Clear documentation", "Collaborative and respectful reviews"]);
    expect(view.improvementAreas).toHaveLength(1);
    expect(view.nextMonthGoals).toHaveLength(2);
  });

  it("shows a single month once", () => {
    expect(build(row({ sourceFirstMonth: "2026-03-01", sourceLastMonth: "2026-03-01" })).period).toBe("March 2026");
  });

  it("marks an insight stale when a review changed after it was made", () => {
    expect(build(row({ staleAt: "2026-12-19T00:00:00+00:00" })).stale).toBe(true);
  });

  it("keeps the database status (draft, approved, rejected)", () => {
    for (const status of ["draft", "approved", "rejected"] as const) expect(build(row({ status })).status).toBe(status);
  });

  it("carries goals with their rationale and success measure", () => {
    const [goal] = build().nextMonthGoals;
    expect(goal).toMatchObject({ goal: expect.any(String), rationale: expect.any(String), successMeasure: expect.any(String) });
    expect(goal.evidence.length).toBeGreaterThan(0);
  });
});

describe("evidence is resolved against the original reviews", () => {
  it("names the month and the field of every reference", () => {
    const [first] = build().strengths[0].evidence;
    expect(first).toMatchObject({ month: "2026-01", monthLabel: "Jan 2026", field: "feedback", fieldLabel: FIELD_LABELS.feedback });
  });

  it("points each reference at the page of the original review", () => {
    const [first] = build().strengths[0].evidence;
    expect(first.href).toBe(`/manager/employees/${EMPLOYEE_ID}/review/2026-01`);
  });

  it("splits the original feedback around the quoted words, so they can be highlighted", () => {
    const [first] = build().strengths[0].evidence;
    expect(first.source).toEqual({
      kind: "feedback",
      before: "Delivered the onboarding checklist on time and ",
      quote: "documented every step clearly",
      after: ". Needs to ask for help sooner when blocked.",
      found: true,
    });
    expect(first.changed).toBe(false);
  });

  it("rebuilds the original text exactly from before + quote + after", () => {
    for (const section of [build().strengths, build().improvementAreas, build().nextMonthGoals]) {
      for (const item of section) {
        for (const evidence of item.evidence) {
          if (evidence.source.kind !== "feedback") continue;
          const { before, quote, after } = evidence.source;
          const original = REVIEWS.find((r) => r.month === evidence.month)!.feedback.replace(/\s+/g, " ").trim();
          expect(before + quote + after).toBe(original);
        }
      }
    }
  });

  it("matches a quote across a line break in the original, with the whitespace normalised", () => {
    const content = validContent();
    content.strengths[0].evidence = [{ month: "2026-02", field: "feedback", quote: "debug failing tests. Missed one stand-up" }];
    const [evidence] = build(row({ content: content as unknown as InsightRow["content"] })).strengths[0].evidence;
    expect(evidence.source).toMatchObject({ kind: "feedback", found: true, quote: "debug failing tests. Missed one stand-up" });
  });

  it("shows the original score for a score reference, with the criterion's name", () => {
    const content = validContent();
    content.strengths[0].evidence = [{ month: "2026-04", field: "attendance", quote: null }];
    const [evidence] = build(row({ content: content as unknown as InsightRow["content"] })).strengths[0].evidence;
    expect(evidence).toMatchObject({ field: "attendance", fieldLabel: "Attendance", changed: false });
    expect(evidence.source).toEqual({ kind: "score", label: "Attendance", value: 5 });
  });

  it.each([
    ["output_quality", "Output Quality", 4],
    ["teamwork", "Teamwork", 4],
  ] as const)("shows the %s score from March", (field, label, value) => {
    const content = validContent();
    content.strengths[0].evidence = [{ month: "2026-03", field, quote: null }];
    const [evidence] = build(row({ content: content as unknown as InsightRow["content"] })).strengths[0].evidence;
    expect(evidence.source).toEqual({ kind: "score", label, value });
  });

  it("flags a review that has changed since: the quote is no longer in it", () => {
    const reviews = appReviews({ "2026-01": "A completely rewritten review of the first month." });
    const [evidence] = build(row(), reviews).strengths[0].evidence;
    expect(evidence.changed).toBe(true);
    expect(evidence.source).toEqual({ kind: "feedback", before: "A completely rewritten review of the first month.", quote: "", after: "", found: false });
  });

  it("flags a month whose review no longer exists", () => {
    const reviews = appReviews().filter((r) => r.month !== "2026-01");
    const [evidence] = build(row(), reviews).strengths[0].evidence;
    expect(evidence.source).toEqual({ kind: "missing" });
    expect(evidence.changed).toBe(false);
  });

  it("uses only this employee's reviews that were passed in", () => {
    const evidence = build(row(), []).strengths[0].evidence;
    expect(evidence.every((e) => e.source.kind === "missing")).toBe(true);
  });

  it("gives every reference a distinct key", () => {
    const view = build();
    const keys = [...view.strengths, ...view.improvementAreas, ...view.nextMonthGoals].flatMap((item) => item.evidence.map((e) => e.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("stored content that does not pass the shared validator is not shown", () => {
  const bad = (edit: (c: Record<string, unknown>) => void) => {
    const content = validContent() as unknown as Record<string, unknown>;
    edit(content);
    return buildInsightView(row({ content: content as InsightRow["content"] }), EMPLOYEE_ID, appReviews());
  };

  it.each([
    ["an extra key", (c: Record<string, unknown>) => (c.score = 5)],
    ["a missing section", (c: Record<string, unknown>) => delete c.summary],
    ["a numeric rating in the summary", (c: Record<string, unknown>) => (c.summary = "She scored 4/5 overall.")],
    ["markup in a detail", (c: Record<string, unknown>) => ((c.strengths as Array<{ detail: string }>)[0].detail = "<script>alert(1)</script>")],
    ["a link in the summary", (c: Record<string, unknown>) => (c.summary = "See https://example.invalid")],
    ["too many strengths", (c: Record<string, unknown>) => ((c.strengths as unknown[]).length = 0)],
  ])("%s", (_name, edit) => {
    expect(bad(edit)).toEqual({ ok: false, problem: "invalid_content" });
  });

  it.each([null, "text", 5, [], {}])("content that is %j", (content) => {
    expect(buildInsightView(row({ content: content as InsightRow["content"] }), EMPLOYEE_ID, appReviews())).toEqual({ ok: false, problem: "invalid_content" });
  });

  it("a row whose months are not first-of-month dates", () => {
    expect(buildInsightView(row({ sourceFirstMonth: "2026-01-15" }), EMPLOYEE_ID, appReviews())).toEqual({ ok: false, problem: "invalid_row" });
  });

  it("hostile review text is carried as plain text and never interpreted", () => {
    const reviews = appReviews({ "2026-01": `Reliable. ${INJECTION_FEEDBACK.markup} documented every step clearly` });
    const [evidence] = build(row(), reviews).strengths[0].evidence;
    expect(evidence.source.kind).toBe("feedback");
    if (evidence.source.kind === "feedback") {
      expect(evidence.source.before).toContain("<script>");
      expect(evidence.source.found).toBe(true);
    }
  });
});

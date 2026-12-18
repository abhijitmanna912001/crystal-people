// @vitest-environment node
import { describe, expect, it } from "vitest";

import { citedMonths, evidencePreserved, resolveEvidence, validateEvidenceAgainstSource } from "./evidence.ts";
import { LIMITS, type InsightContent } from "./insight-schema.ts";
import type { Issue } from "./issues.ts";
import { EVIDENCE_CASES, originalContent } from "./testing/evidence-cases.ts";
import { REVIEWS, snapshot, validContent } from "./testing/fixtures.ts";

function check(content: InsightContent, reviews = REVIEWS): Issue[] {
  return validateEvidenceAgainstSource(content, snapshot(reviews));
}

/** Findings about the first reference only. Other items are not under test when a custom source is used. */
function checkFirst(content: InsightContent, reviews = REVIEWS): Issue[] {
  return check(content, reviews).filter((i) => i.path.startsWith("strengths[0].evidence[0]"));
}

function codesAt(content: InsightContent, path: string, reviews = REVIEWS): string[] {
  return check(content, reviews)
    .filter((i) => i.path === path)
    .map((i) => i.code);
}

/** Replaces the first strength's first evidence entry. */
function withFirstEvidence(ref: InsightContent["strengths"][number]["evidence"][number]): InsightContent {
  const content = validContent();
  content.strengths[0].evidence = [ref];
  return content;
}

describe("validateEvidenceAgainstSource: real evidence", () => {
  it("accepts evidence that points at real months, fields and quotes", () => {
    expect(check(validContent())).toEqual([]);
  });

  it("accepts a score-field reference with a null quote", () => {
    expect(check(withFirstEvidence({ month: "2026-03", field: "output_quality", quote: null }))).toEqual([]);
  });

  it("accepts every month of the snapshot", () => {
    for (const review of REVIEWS) {
      const content = withFirstEvidence({ month: review.month, field: "attendance", quote: null });
      expect(check(content)).toEqual([]);
    }
  });
});

describe("fabricated or wrong months", () => {
  it.each(["2025-12", "2026-05", "2027-01", "1999-01"])("rejects the month %s, which is not in the source", (month) => {
    const content = withFirstEvidence({ month, field: "feedback", quote: "documented every step clearly" });
    expect(codesAt(content, "strengths[0].evidence[0].month")).toEqual(["evidence_month_unknown"]);
  });

  it("rejects a month that is not in the source even for a score field", () => {
    const content = withFirstEvidence({ month: "2026-09", field: "teamwork", quote: null });
    expect(codesAt(content, "strengths[0].evidence[0].month")).toEqual(["evidence_month_unknown"]);
  });

  it("checks against THIS snapshot: a month that exists elsewhere is unknown here", () => {
    const content = withFirstEvidence({ month: "2026-04", field: "feedback", quote: "wrote a clear summary for the team" });
    expect(codesAt(content, "strengths[0].evidence[0].month", REVIEWS.slice(0, 3))).toEqual(["evidence_month_unknown"]);
  });
});

describe("fields and quotes together", () => {
  it("requires a quote for feedback evidence", () => {
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: null });
    expect(codesAt(content, "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_required"]);
  });

  it.each(["output_quality", "attendance", "teamwork"] as const)(
    "rejects a quote on the score field %s",
    (field) => {
      const content = withFirstEvidence({ month: "2026-01", field, quote: "documented every step clearly" });
      expect(codesAt(content, "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_allowed"]);
    },
  );

  it("rejects a quote taken from a different month's feedback", () => {
    // The words are real, but they are April's, not January's.
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: "wrote a clear summary for the team" });
    expect(codesAt(content, "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_found"]);
  });

  it("rejects a feedback quote cited under the right month but the wrong field", () => {
    // Real feedback words filed under a score field.
    const content = withFirstEvidence({ month: "2026-01", field: "attendance", quote: "documented every step clearly" });
    expect(codesAt(content, "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_allowed"]);
  });
});

describe("quote matching", () => {
  const quote = (text: string) => withFirstEvidence({ month: "2026-01", field: "feedback", quote: text });

  it.each([
    ["a paraphrase", "wrote every step down clearly"],
    ["a changed word", "documented every step carefully"],
    ["different case", "Documented every step clearly"],
    ["a dropped word", "documented step clearly"],
    ["words out of order", "every step documented clearly"],
    ["an ellipsis joining two parts", "Delivered the onboarding checklist ... ask for help sooner"],
    ["two separate parts joined", "documented every step clearly. sooner when blocked."],
    ["a made-up sentence", "Exceeded every target this quarter."],
    ["a corrected typo or accent", "documentéd every step clearly"],
    ["extra trailing words", "documented every step clearly and quickly"],
  ])("rejects %s", (_name, text) => {
    expect(codesAt(quote(text), "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_found"]);
  });

  it("accepts an exact excerpt from the middle", () => {
    expect(check(quote("onboarding checklist on time"))).toEqual([]);
  });

  it("accepts the whole feedback", () => {
    expect(check(quote(REVIEWS[0].feedback))).toEqual([]);
  });

  it("accepts a quote that runs across a sentence boundary, if it is contiguous", () => {
    expect(check(quote("documented every step clearly. Needs to ask for help"))).toEqual([]);
  });

  it("is case sensitive and punctuation sensitive", () => {
    expect(check(quote("Needs to ask for help sooner when blocked."))).toEqual([]);
    expect(codesAt(quote("Needs to ask for help sooner when blocked"), "strengths[0].evidence[0].quote")).toEqual([]);
    expect(codesAt(quote("needs to ask for help sooner when blocked."), "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_found"]);
  });
});

describe("whitespace normalization", () => {
  it("matches a quote that spans a line break in the source (the break counts as one space)", () => {
    // The February feedback has a newline between its two sentences.
    const content = withFirstEvidence({
      month: "2026-02",
      field: "feedback",
      quote: "debug failing tests. Missed one stand-up without notice.",
    });
    expect(check(content)).toEqual([]);
  });

  it("matches a quote written with extra spaces or tabs", () => {
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: "documented   every\tstep clearly" });
    expect(check(content)).toEqual([]);
  });

  it("matches when the SOURCE has odd spacing", () => {
    const reviews = [
      { ...REVIEWS[0], feedback: "Delivered   the onboarding\n\nchecklist on time and\u00a0documented every step clearly." },
      REVIEWS[1],
    ];
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: "the onboarding checklist on time" });
    expect(checkFirst(content, reviews)).toEqual([]);
  });

  it("ignores invisible characters hidden in the source", () => {
    const reviews = [{ ...REVIEWS[0], feedback: "Deliv\u200bered the onboarding checklist on time and documented every\u202e step clearly." }, REVIEWS[1]];
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: "Delivered the onboarding checklist" });
    expect(checkFirst(content, reviews)).toEqual([]);
  });

  it("does not let whitespace create words that are not there", () => {
    const content = withFirstEvidence({ month: "2026-01", field: "feedback", quote: "document ed every step clearly" });
    expect(codesAt(content, "strengths[0].evidence[0].quote")).toEqual(["evidence_quote_not_found"]);
  });
});

describe("quote length", () => {
  const short = (text: string, feedback: string) => {
    const reviews = [{ ...REVIEWS[0], feedback }, REVIEWS[1]];
    return checkFirst(withFirstEvidence({ month: "2026-01", field: "feedback", quote: text }), reviews);
  };

  it(`rejects a quote shorter than ${LIMITS.quoteMin} characters, even if it appears in the source`, () => {
    expect(short("on time", "Delivered on time and documented well.")).toEqual([
      { code: "evidence_quote_too_short", path: "strengths[0].evidence[0].quote" },
    ]);
  });

  it(`accepts exactly ${LIMITS.quoteMin} characters`, () => {
    expect(short("on time.", "Delivered on time. Documented well.")).toEqual([]);
  });

  it("accepts a short quote that is the whole of a short feedback", () => {
    expect(short("Great.", "Great.")).toEqual([]);
  });

  it("rejects a short fragment of a short feedback", () => {
    expect(codesAt(withFirstEvidence({ month: "2026-01", field: "feedback", quote: "Gre" }), "strengths[0].evidence[0].quote", [
      { ...REVIEWS[0], feedback: "Great." },
      REVIEWS[1],
    ])).toEqual(["evidence_quote_too_short"]);
  });
});

describe("duplicates and reporting", () => {
  it("rejects the same reference twice inside one item", () => {
    const ref = { month: "2026-01", field: "feedback" as const, quote: "documented every step clearly" };
    const content = validContent();
    content.strengths[0].evidence = [ref, { ...ref }];
    expect(codesAt(content, "strengths[0].evidence[1]")).toContain("evidence_duplicate");
  });

  it("allows the same reference in two different items", () => {
    const content = validContent();
    content.improvementAreas[0].evidence = [structuredClone(content.strengths[0].evidence[0])];
    expect(check(content)).toEqual([]);
  });

  it("reports every bad reference, with paths, and never repeats the quote", () => {
    const content = validContent();
    content.strengths[0].evidence = [
      { month: "2026-09", field: "feedback", quote: "FABRICATED-SENTENCE-MARKER" },
      { month: "2026-01", field: "feedback", quote: "ANOTHER-FABRICATED-MARKER" },
    ];
    const issues = check(content);
    expect(issues.map((i) => `${i.code}@${i.path}`)).toEqual([
      "evidence_month_unknown@strengths[0].evidence[0].month",
      "evidence_quote_not_found@strengths[0].evidence[1].quote",
    ]);
    expect(JSON.stringify(issues)).not.toContain("MARKER");
  });

  it("covers all three sections", () => {
    const content = validContent();
    content.strengths[0].evidence = [{ month: "2030-01", field: "teamwork", quote: null }];
    content.improvementAreas[0].evidence = [{ month: "2030-02", field: "teamwork", quote: null }];
    content.nextMonthGoals[0].evidence = [{ month: "2030-03", field: "teamwork", quote: null }];
    expect(check(content).map((i) => i.path)).toEqual([
      "strengths[0].evidence[0].month",
      "improvementAreas[0].evidence[0].month",
      "nextMonthGoals[0].evidence[0].month",
    ]);
  });
});

describe("evidencePreserved: manager edits leave the evidence alone", () => {
  it.each(EVIDENCE_CASES.map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    const original = originalContent();
    const edited = testCase.edit(originalContent());
    expect(evidencePreserved(original, edited)).toBe(testCase.preserved);
  });

  it("is not tricked by object key order", () => {
    const original = originalContent();
    const edited = originalContent();
    edited.strengths[0].evidence[0] = { quote: edited.strengths[0].evidence[0].quote, field: "feedback", month: "2026-01" };
    expect(evidencePreserved(original, edited)).toBe(true);
  });

  it("works on content that went through the validator's normalization", () => {
    const original = originalContent();
    const edited = originalContent();
    edited.strengths[0].detail = "  Rewritten   detail. ";
    expect(evidencePreserved(original, edited)).toBe(true);
  });
});

describe("resolveEvidence", () => {
  it("returns the complete original feedback for a feedback reference", () => {
    const resolved = resolveEvidence({ month: "2026-01", field: "feedback", quote: "documented every step clearly" }, REVIEWS);
    expect(resolved).toEqual({
      kind: "feedback",
      month: "2026-01",
      quote: "documented every step clearly",
      feedback: REVIEWS[0].feedback,
    });
  });

  it("returns the original score for a score reference", () => {
    expect(resolveEvidence({ month: "2026-04", field: "attendance", quote: null }, REVIEWS)).toEqual({
      kind: "score",
      month: "2026-04",
      field: "attendance",
      value: 5,
    });
  });

  it("returns null when the month is not in the source", () => {
    expect(resolveEvidence({ month: "2025-01", field: "teamwork", quote: null }, REVIEWS)).toBeNull();
  });
});

describe("citedMonths", () => {
  it("lists each cited month once, oldest first", () => {
    expect(citedMonths(validContent())).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
  });
});

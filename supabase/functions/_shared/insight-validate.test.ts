// @vitest-environment node
import { describe, expect, it } from "vitest";

import { LIMITS, type InsightContent } from "./insight-schema.ts";
import { eachEvidence, proseProblems, validateInsightContent } from "./insight-validate.ts";
import { MAX_ISSUES, type Issue } from "./issues.ts";
import { validContent } from "./testing/fixtures.ts";

function failures(raw: unknown): Issue[] {
  const result = validateInsightContent(raw);
  if (result.ok) throw new Error("expected the content to be rejected");
  return result.error;
}

function codes(raw: unknown): string[] {
  return failures(raw).map((i) => i.code);
}

function has(raw: unknown, code: string, path?: string): boolean {
  return failures(raw).some((i) => i.code === code && (path === undefined || i.path === path));
}

describe("a valid insight", () => {
  it("is accepted", () => {
    expect(validateInsightContent(validContent()).ok).toBe(true);
  });

  it("is returned as a copy, and the input is not changed", () => {
    const input = validContent();
    input.summary = "  Padded   summary \n with   gaps. ";
    const before = structuredClone(input);
    const result = validateInsightContent(input);
    expect(result.ok && result.value.summary).toBe("Padded summary with gaps.");
    expect(input).toEqual(before);
    expect(result.ok && result.value).not.toBe(input);
  });

  it("collapses whitespace in prose and in quotes, so what is stored is what was checked", () => {
    const input = validContent();
    input.strengths[0].title = " Clear\n   documentation ";
    input.strengths[0].evidence[0].quote = "documented   every\nstep clearly";
    const result = validateInsightContent(input);
    expect(result.ok && result.value.strengths[0].title).toBe("Clear documentation");
    expect(result.ok && result.value.strengths[0].evidence[0].quote).toBe("documented every step clearly");
  });

  it("accepts the largest counts", () => {
    const input = validContent();
    while (input.strengths.length < LIMITS.strengths.maxItems) input.strengths.push(structuredClone(input.strengths[0]));
    while (input.nextMonthGoals.length < LIMITS.nextMonthGoals.maxItems) input.nextMonthGoals.push(structuredClone(input.nextMonthGoals[0]));
    expect(validateInsightContent(input).ok).toBe(true);
  });

  it("accepts text exactly at each limit", () => {
    const input = validContent();
    input.summary = "s".repeat(LIMITS.summary.max);
    input.strengths[0].title = "t".repeat(LIMITS.title.max);
    input.strengths[0].detail = "d".repeat(LIMITS.detail.max);
    input.nextMonthGoals[0].goal = "g".repeat(LIMITS.goal.max);
    input.nextMonthGoals[0].rationale = "r".repeat(LIMITS.rationale.max);
    input.nextMonthGoals[0].successMeasure = "m".repeat(LIMITS.successMeasure.max);
    input.strengths[0].evidence[0].quote = "q".repeat(LIMITS.quote.max);
    expect(validateInsightContent(input).ok).toBe(true);
  });
});

describe("not an insight at all", () => {
  it.each([
    ["null", null],
    ["a string", "text"],
    ["a number", 5],
    ["an array", []],
    ["undefined", undefined],
  ])("%s is rejected", (_name, value) => {
    expect(codes(value)).toEqual(["not_an_object"]);
  });
});

describe("keys", () => {
  it.each(["summary", "strengths", "improvementAreas", "nextMonthGoals"])("a missing %s is reported", (key) => {
    const input = validContent() as unknown as Record<string, unknown>;
    delete input[key];
    expect(has(input, "missing_key", key)).toBe(true);
  });

  it("rejects an extra top-level key, such as a score the AI must not produce", () => {
    const input = { ...validContent(), overallScore: 4 };
    // The finding points at the parent (the root, here), never at the key's name.
    expect(failures(input)).toEqual([{ code: "unexpected_key", path: "" }]);
  });

  it("rejects an extra key inside an item", () => {
    const input = validContent() as unknown as { strengths: Array<Record<string, unknown>> };
    input.strengths[0].rating = 5;
    expect(failures(input)).toEqual([{ code: "unexpected_key", path: "strengths[0]" }]);
  });

  it("rejects an extra key inside a goal and inside evidence", () => {
    const input = validContent() as unknown as {
      nextMonthGoals: Array<Record<string, unknown>>;
      strengths: Array<{ evidence: Array<Record<string, unknown>> }>;
    };
    input.nextMonthGoals[0].priority = "high";
    input.strengths[0].evidence[0].score = 5;
    expect(has(input, "unexpected_key", "nextMonthGoals[0]")).toBe(true);
    expect(has(input, "unexpected_key", "strengths[0].evidence[0]")).toBe(true);
  });

  it("reports a missing key inside an item and inside evidence", () => {
    const input = validContent() as unknown as {
      strengths: Array<Record<string, unknown> & { evidence: Array<Record<string, unknown>> }>;
    };
    delete input.strengths[0].detail;
    delete input.strengths[1].evidence[0].quote;
    expect(has(input, "missing_key", "strengths[0].detail")).toBe(true);
    expect(has(input, "missing_key", "strengths[1].evidence[0].quote")).toBe(true);
  });

  it("treats a literal __proto__ key from JSON as an unexpected key", () => {
    const input = JSON.parse(
      `{"__proto__": {"admin": true}, "summary": "s", "strengths": [], "improvementAreas": [], "nextMonthGoals": []}`,
    );
    // (The empty lists are also reported; what matters is the key is flagged
    // and its name is not copied into the finding.)
    expect(failures(input)).toContainEqual({ code: "unexpected_key", path: "" });
    expect(JSON.stringify(failures(input))).not.toContain("__proto__");
  });
});

describe("types", () => {
  it("rejects a number where text is expected", () => {
    const input = { ...validContent(), summary: 4 };
    expect(has(input, "wrong_type", "summary")).toBe(true);
  });

  it("rejects an object where a list is expected", () => {
    expect(has({ ...validContent(), strengths: {} }, "wrong_type", "strengths")).toBe(true);
    expect(has({ ...validContent(), nextMonthGoals: "none" }, "wrong_type", "nextMonthGoals")).toBe(true);
  });

  it("rejects evidence that is not a list, and entries that are not objects", () => {
    const a = validContent() as unknown as { strengths: Array<{ evidence: unknown }> };
    a.strengths[0].evidence = "see review";
    expect(has(a, "wrong_type", "strengths[0].evidence")).toBe(true);
    const b = validContent() as unknown as { strengths: Array<{ evidence: unknown[] }> };
    b.strengths[0].evidence = ["2026-01"];
    expect(has(b, "not_an_object", "strengths[0].evidence[0]")).toBe(true);
  });

  it("rejects an item that is not an object", () => {
    const input = validContent() as unknown as { improvementAreas: unknown[] };
    input.improvementAreas = ["no evidence here"];
    expect(has(input, "not_an_object", "improvementAreas[0]")).toBe(true);
  });
});

describe("counts", () => {
  it.each([
    ["strengths", 1, "too_few_items"],
    ["strengths", 5, "too_many_items"],
    ["improvementAreas", 0, "too_few_items"],
    ["improvementAreas", 5, "too_many_items"],
    ["nextMonthGoals", 1, "too_few_items"],
    ["nextMonthGoals", 5, "too_many_items"],
  ] as const)("%s with %i items gives %s", (section, count, code) => {
    const input = validContent();
    const list = input[section] as unknown[];
    const first = list[0];
    list.length = 0;
    for (let i = 0; i < count; i++) list.push(structuredClone(first));
    expect(has(input, code, section)).toBe(true);
  });

  it("requires at least one and at most three evidence entries per item", () => {
    const none = validContent();
    none.strengths[0].evidence = [];
    expect(has(none, "too_few_items", "strengths[0].evidence")).toBe(true);

    const four = validContent();
    four.strengths[0].evidence = [
      { month: "2026-01", field: "feedback", quote: "documented every step" },
      { month: "2026-02", field: "teamwork", quote: null },
      { month: "2026-03", field: "attendance", quote: null },
      { month: "2026-04", field: "output_quality", quote: null },
    ];
    expect(has(four, "too_many_items", "strengths[0].evidence")).toBe(true);
  });
});

describe("text length and emptiness", () => {
  it.each([
    ["summary", (c: InsightContent, v: string) => (c.summary = v), LIMITS.summary.max, "summary"],
    ["title", (c: InsightContent, v: string) => (c.strengths[0].title = v), LIMITS.title.max, "strengths[0].title"],
    ["detail", (c: InsightContent, v: string) => (c.improvementAreas[0].detail = v), LIMITS.detail.max, "improvementAreas[0].detail"],
    ["goal", (c: InsightContent, v: string) => (c.nextMonthGoals[0].goal = v), LIMITS.goal.max, "nextMonthGoals[0].goal"],
    ["rationale", (c: InsightContent, v: string) => (c.nextMonthGoals[0].rationale = v), LIMITS.rationale.max, "nextMonthGoals[0].rationale"],
    ["successMeasure", (c: InsightContent, v: string) => (c.nextMonthGoals[0].successMeasure = v), LIMITS.successMeasure.max, "nextMonthGoals[0].successMeasure"],
  ])("%s: one character over the limit is rejected, empty and blank are rejected", (_name, set, max, path) => {
    const over = validContent();
    set(over, "x".repeat(max + 1));
    expect(has(over, "text_too_long", path)).toBe(true);

    for (const blank of ["", "   ", "\n\t "]) {
      const empty = validContent();
      set(empty, blank);
      expect(has(empty, "empty_text", path), JSON.stringify(blank)).toBe(true);
    }
  });

  it("measures length after whitespace is collapsed", () => {
    const input = validContent();
    input.summary = `${"a ".repeat(LIMITS.summary.max / 2)}   `;
    expect(validateInsightContent(input).ok).toBe(true);
  });

  it("rejects content over the byte limit even when every field is within its character limit", () => {
    const wide = "日"; // 3 bytes in UTF-8, one character
    const input = validContent();
    const evidence = input.strengths[0].evidence.slice(0, 1);
    const item = () => ({
      title: wide.repeat(LIMITS.title.max),
      detail: wide.repeat(LIMITS.detail.max),
      evidence: structuredClone(evidence),
    });
    const goal = () => ({
      goal: wide.repeat(LIMITS.goal.max),
      rationale: wide.repeat(LIMITS.rationale.max),
      successMeasure: wide.repeat(LIMITS.successMeasure.max),
      evidence: structuredClone(evidence),
    });
    input.summary = wide.repeat(LIMITS.summary.max);
    input.strengths = [item(), item(), item(), item()];
    input.improvementAreas = [item(), item(), item(), item()];
    input.nextMonthGoals = [goal(), goal(), goal(), goal()];
    expect(codes(input)).toEqual(["content_too_large"]);
  });
});

describe("control characters", () => {
  it.each([
    ["a zero width space", "Clear\u200b documentation"],
    ["a right-to-left override", "Clear \u202edocumentation"],
    ["a NUL", "Clear\u0000 documentation"],
    ["an escape", "Clear\u001b documentation"],
    ["a byte order mark", "\ufeffClear documentation"],
  ])("rejects %s in prose", (_name, text) => {
    const input = validContent();
    input.strengths[0].title = text;
    expect(has(input, "control_characters", "strengths[0].title")).toBe(true);
  });

  it("rejects them in a quote as well", () => {
    const input = validContent();
    input.strengths[0].evidence[0].quote = "documented\u200b every step";
    expect(has(input, "control_characters", "strengths[0].evidence[0].quote")).toBe(true);
  });

  it("allows line breaks and tabs, which are collapsed", () => {
    const input = validContent();
    input.summary = "First line.\nSecond line.\tThird.";
    expect(validateInsightContent(input).ok).toBe(true);
  });
});

describe("plain prose only", () => {
  it.each([
    ["an HTML tag", "<b>Strong</b> work", "markup_not_allowed"],
    ["a script tag", "<script>alert(1)</script>", "markup_not_allowed"],
    ["a bare angle bracket", "Output < expectations", "markup_not_allowed"],
    ["a markdown link", "See [the doc](https://example.invalid)", "markup_not_allowed"],
    ["bold", "This is **important**", "markup_not_allowed"],
    ["underscore bold", "This is __important__", "markup_not_allowed"],
    ["a code span", "Use `rm -rf`", "markup_not_allowed"],
    ["a heading", "Intro\n# Heading", "markup_not_allowed"],
    ["an https link", "Details at https://example.invalid/page", "url_not_allowed"],
    ["an http link", "Details at http://example.invalid", "url_not_allowed"],
    ["a www host", "Visit www.example.invalid", "url_not_allowed"],
    ["a javascript scheme", "javascript:alert(1)", "url_not_allowed"],
    ["a data scheme", "data:text/html;base64,AAAA", "url_not_allowed"],
    ["an email address", "Contact someone@example.invalid", "email_not_allowed"],
  ])("rejects %s", (_name, text, code) => {
    expect(proseProblems(text)).toContain(code);
    const input = validContent();
    input.summary = text;
    expect(has(input, code, "summary")).toBe(true);
  });

  it("applies the same rules to goals, rationales and success measures", () => {
    for (const field of ["goal", "rationale", "successMeasure"] as const) {
      const input = validContent();
      input.nextMonthGoals[0][field] = "Read https://example.invalid first";
      expect(has(input, "url_not_allowed", `nextMonthGoals[0].${field}`), field).toBe(true);
    }
  });

  it("does NOT apply the prose rules to a verbatim quote (the manager wrote it)", () => {
    const input = validContent();
    input.strengths[0].evidence[0].quote = "see https://example.invalid, rated 4/5 <ok>";
    expect(validateInsightContent(input).ok).toBe(true);
  });

  it.each([
    "Completed 5 tasks ahead of schedule.",
    "The employee closed three tickets per week.",
    "Mentored 2 colleagues during onboarding.",
    "Attendance improved after March.",
    "The review window covers 4 months.",
    "Teamwork stayed consistent across the period.",
  ])("allows ordinary prose: %s", (text) => {
    expect(proseProblems(text)).toEqual([]);
  });
});

describe("no numeric rating claims in generated prose", () => {
  it.each([
    "The employee earned 4/5 on teamwork.",
    "Output quality was 3.5 out of 5.",
    "She scored 4 in attendance.",
    "Scored five for output quality.",
    "A rating of 3 for teamwork.",
    "Rated 5 on every criterion.",
    "He was rated four overall.",
    "Four out of five is a fair description.",
    "A solid 4 stars.",
    "five-star work",
    "The average of 4 shows steady work.",
    "The mean score was 3.5.",
    "Scores held at 4 across the period.",
  ])("rejects: %s", (text) => {
    const input = validContent();
    input.strengths[0].detail = text;
    expect(has(input, "numeric_rating_claim", "strengths[0].detail")).toBe(true);
  });

  it("rejects a rating claim in the summary, a goal and a success measure", () => {
    for (const set of [
      (c: InsightContent) => (c.summary = "Overall 4/5."),
      (c: InsightContent) => (c.nextMonthGoals[0].goal = "Raise teamwork to 5/5."),
      (c: InsightContent) => (c.nextMonthGoals[0].successMeasure = "Be rated 5 next month."),
      (c: InsightContent) => (c.improvementAreas[0].title = "Scored 2 on handovers"),
    ]) {
      const input = validContent();
      set(input);
      expect(codes(input)).toContain("numeric_rating_claim");
    }
  });
});

describe("evidence shape", () => {
  function withRef(ref: Record<string, unknown>) {
    const input = validContent() as unknown as { strengths: Array<{ evidence: Array<Record<string, unknown>> }> };
    input.strengths[0].evidence[0] = ref;
    return input;
  }

  it.each(["2026-13", "2026-00", "26-01", "2026-1", "2026-01-01", "January", "", " 2026-01"])(
    "rejects the month %j",
    (month) => {
      expect(has(withRef({ month, field: "feedback", quote: "documented every step" }), "invalid_month", "strengths[0].evidence[0].month")).toBe(true);
    },
  );

  it("rejects a month that is not text", () => {
    expect(has(withRef({ month: 202601, field: "feedback", quote: "documented every step" }), "invalid_month")).toBe(true);
  });

  it.each(["score", "Feedback", "overall", "", "output quality"])("rejects the field %j", (field) => {
    expect(has(withRef({ month: "2026-01", field, quote: null }), "invalid_field", "strengths[0].evidence[0].field")).toBe(true);
  });

  it("rejects a quote that is not a string or null, empty, or too long", () => {
    expect(has(withRef({ month: "2026-01", field: "feedback", quote: 5 }), "invalid_quote")).toBe(true);
    expect(has(withRef({ month: "2026-01", field: "feedback", quote: "   " }), "invalid_quote")).toBe(true);
    expect(has(withRef({ month: "2026-01", field: "feedback", quote: "q".repeat(LIMITS.quote.max + 1) }), "text_too_long")).toBe(true);
  });

  it("accepts a null quote at this stage (whether it is allowed depends on the field; see evidence.ts)", () => {
    expect(validateInsightContent(withRef({ month: "2026-01", field: "feedback", quote: null })).ok).toBe(true);
  });
});

describe("findings never contain the content", () => {
  it("names codes and paths only", () => {
    const secret = "TOP-SECRET-FEEDBACK-MARKER";
    const input = validContent();
    input.strengths[0].detail = `<b>${secret}</b> rated 5/5 https://example.invalid/${secret}`;
    input.strengths[0].evidence[0].quote = `${secret}\u200b`;
    (input as unknown as Record<string, unknown>)[secret] = secret;
    expect(JSON.stringify(failures(input))).not.toContain(secret);
  });

  it("stops at MAX_ISSUES, so hostile input stays cheap", () => {
    const input = validContent() as unknown as { strengths: unknown[] };
    input.strengths = Array.from({ length: 5000 }, () => ({}));
    expect(failures(input).length).toBeLessThanOrEqual(MAX_ISSUES);
  });
});

describe("eachEvidence", () => {
  it("visits every reference with its path", () => {
    const seen: string[] = [];
    eachEvidence(validContent(), (_ref, path) => seen.push(path));
    expect(seen).toContain("strengths[0].evidence[0]");
    expect(seen).toContain("nextMonthGoals[1].evidence[1]");
    expect(seen).toHaveLength(2 + 3 + 2 + 1 + 2);
  });
});

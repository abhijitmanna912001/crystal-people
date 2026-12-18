// The insight modules are written once, in supabase/functions/_shared, and used
// from two places: the Deno Edge Function and (from Task 6) Next.js. This test
// imports them the way Next.js code will, through the "@insight-shared" alias,
// in the default jsdom environment, and checks they work there with no Node,
// Deno or secret in sight. It also pins the contract Next.js relies on: the same
// validator for manager edits, and evidence that managers can not change.

import { describe, expect, it } from "vitest";

import { evidencePreserved, resolveEvidence, validateEvidenceAgainstSource } from "@insight-shared/evidence.ts";
import { generateInsight } from "@insight-shared/generate.ts";
import { validateInsightContent } from "@insight-shared/insight-validate.ts";
import { parseReviewSnapshot } from "@insight-shared/source-snapshot.ts";
import { EVIDENCE_CASES, originalContent } from "@insight-shared/testing/evidence-cases.ts";
import { rawSnapshot, REVIEWS, snapshot, validContent } from "@insight-shared/testing/fixtures.ts";
import { contentBody, fakeFetch, okStep, testClient } from "@insight-shared/testing/mock-openai.ts";

describe("shared insight modules, imported from Next.js code", () => {
  it("validates insight content (the check a manager edit goes through)", () => {
    expect(validateInsightContent(validContent()).ok).toBe(true);
  });

  it("holds a manager's edit to the same rules as the model's output", () => {
    const edit = validContent();
    edit.strengths[0].detail = "The employee scored 5/5 here.";
    const result = validateInsightContent(edit);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.map((i) => i.code)).toContain("numeric_rating_claim");
  });

  it("parses the snapshot the database returns", () => {
    expect(parseReviewSnapshot(rawSnapshot()).ok).toBe(true);
  });

  it("lets a manager rewrite text but not evidence", () => {
    for (const testCase of EVIDENCE_CASES) {
      const edited = validateInsightContent(testCase.edit(originalContent()));
      // Some cases are rejected earlier, as invalid content; none may be accepted AND change evidence.
      if (edited.ok) expect(evidencePreserved(originalContent(), edited.value), testCase.name).toBe(testCase.preserved);
    }
  });

  it("shows the original review next to a claim's evidence", () => {
    const ref = validContent().strengths[0].evidence[0];
    expect(resolveEvidence(ref, REVIEWS)).toMatchObject({ kind: "feedback", month: ref.month, feedback: REVIEWS[0].feedback });
  });

  it("verifies evidence against the source reviews", () => {
    expect(validateEvidenceAgainstSource(validContent(), snapshot())).toEqual([]);
  });

  it("runs the whole generation flow against a mocked OpenAI, with no key and no network", async () => {
    const fake = fakeFetch([okStep(contentBody(validContent()))]);
    const outcome = await generateInsight({
      snapshot: snapshot(),
      model: "test-model-not-real",
      client: testClient(fake.fetchFn).options,
    });
    expect(outcome.ok).toBe(true);
    expect(fake.calls).toHaveLength(1);
  });
});

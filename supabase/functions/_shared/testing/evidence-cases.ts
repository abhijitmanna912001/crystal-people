// Cases for "does a manager's edit leave the evidence alone?".
//
// The same cases are used by:
//   * evidence.test.ts, against the TypeScript rule (evidencePreserved);
//   * a parity check against the database rule private.insight_evidence_preserved,
//     which is the one actually enforced. Task 6 turns that check into an
//     automated integration test. If the two ever disagree, the database wins
//     and this TypeScript rule is wrong.

import type { InsightContent } from "../insight-schema.ts";
import { evidence, validContent } from "./fixtures.ts";

export type EvidenceCase = {
  name: string;
  /** Builds the edited content from a fresh copy of the original. */
  edit: (content: InsightContent) => InsightContent;
  /** True when the edit leaves the evidence intact. */
  preserved: boolean;
};

export const EVIDENCE_CASES: EvidenceCase[] = [
  { name: "no change", edit: (c) => c, preserved: true },
  {
    name: "rewriting every text field",
    edit: (c) => {
      c.summary = "Rewritten summary.";
      for (const item of [...c.strengths, ...c.improvementAreas]) {
        item.title = "New title";
        item.detail = "New detail.";
      }
      for (const goal of c.nextMonthGoals) {
        goal.goal = "New goal.";
        goal.rationale = "New rationale.";
        goal.successMeasure = "New measure.";
      }
      return c;
    },
    preserved: true,
  },
  { name: "editing only the summary", edit: (c) => ({ ...c, summary: "Only the summary changed." }), preserved: true },
  {
    name: "deleting the first strength",
    edit: (c) => ({ ...c, strengths: c.strengths.slice(1) }),
    preserved: true,
  },
  {
    name: "deleting the last strength",
    edit: (c) => ({ ...c, strengths: c.strengths.slice(0, -1) }),
    preserved: true,
  },
  { name: "deleting every item in a section", edit: (c) => ({ ...c, improvementAreas: [] }), preserved: true },
  { name: "keeping only the second goal", edit: (c) => ({ ...c, nextMonthGoals: c.nextMonthGoals.slice(1) }), preserved: true },
  {
    name: "swapping the evidence of two strengths",
    edit: (c) => {
      const [a, b] = c.strengths;
      const held = a.evidence;
      a.evidence = b.evidence;
      b.evidence = held;
      return c;
    },
    preserved: false,
  },
  {
    name: "reordering the strengths",
    edit: (c) => ({ ...c, strengths: [c.strengths[1], c.strengths[0]] }),
    preserved: false,
  },
  {
    name: "reordering the goals",
    edit: (c) => ({ ...c, nextMonthGoals: [c.nextMonthGoals[1], c.nextMonthGoals[0]] }),
    preserved: false,
  },
  {
    name: "duplicating a strength",
    edit: (c) => ({ ...c, strengths: [...c.strengths, structuredClone(c.strengths[0])] }),
    preserved: false,
  },
  {
    name: "giving the second strength the first one's evidence",
    edit: (c) => {
      c.strengths[1].evidence = structuredClone(c.strengths[0].evidence);
      return c;
    },
    preserved: false,
  },
  {
    name: "changing a quote",
    edit: (c) => {
      c.strengths[0].evidence[0].quote = "documented every step carefully";
      return c;
    },
    preserved: false,
  },
  {
    name: "changing a month",
    edit: (c) => {
      c.strengths[0].evidence[0].month = "2026-02";
      return c;
    },
    preserved: false,
  },
  {
    name: "changing a field",
    edit: (c) => {
      c.improvementAreas[0].evidence[0] = { ...evidence.qualityMarch };
      return c;
    },
    preserved: false,
  },
  {
    name: "adding an evidence entry to an item",
    edit: (c) => {
      c.strengths[0].evidence.push({ ...evidence.reviews });
      return c;
    },
    preserved: false,
  },
  {
    name: "removing an evidence entry from an item",
    edit: (c) => {
      c.strengths[1].evidence.pop();
      return c;
    },
    preserved: false,
  },
  {
    name: "emptying an item's evidence",
    edit: (c) => {
      c.improvementAreas[0].evidence = [];
      return c;
    },
    preserved: false,
  },
  {
    name: "adding a new goal with new evidence",
    edit: (c) => ({
      ...c,
      nextMonthGoals: [
        ...c.nextMonthGoals,
        { goal: "Invented.", rationale: "Invented.", successMeasure: "Invented.", evidence: [{ ...evidence.standup }] },
      ],
    }),
    preserved: false,
  },
  {
    name: "moving an item into another section",
    edit: (c) => ({
      ...c,
      strengths: [...c.strengths, c.improvementAreas[0]],
      improvementAreas: [],
    }),
    preserved: false,
  },
];

/** The unedited content, for building the "original" side of a case. */
export function originalContent(): InsightContent {
  return validContent();
}

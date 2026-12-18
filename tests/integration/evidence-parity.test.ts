// The TypeScript rule for "did an edit leave the evidence alone?" (used by the
// Server Actions, to fail early and with a clear message) must agree with the SQL
// rule the database actually enforces. Both run over the same 20-case corpus.
// If they ever disagree, the database is right and the TypeScript is wrong.
import { describe, expect, it } from "vitest";
import { evidencePreserved } from "@insight-shared/evidence.ts";
import { EVIDENCE_CASES } from "@insight-shared/testing/evidence-cases.ts";
import { validContent } from "@insight-shared/testing/fixtures.ts";
import { sql } from "../support/local-db";

const literal = (value: unknown) => `$parity$${JSON.stringify(value).replaceAll("$parity$", "")}$parity$::jsonb`;

describe("evidence-edit rules: TypeScript against SQL", () => {
  it("has the full corpus (the check below is not vacuous)", () => {
    expect(EVIDENCE_CASES).toHaveLength(20);
    expect(EVIDENCE_CASES.some((c) => c.preserved)).toBe(true);
    expect(EVIDENCE_CASES.some((c) => !c.preserved)).toBe(true);
  });

  const original = validContent();
  const results = EVIDENCE_CASES.map((c) => ({
    name: c.name,
    expected: c.preserved,
    edited: c.edit(structuredClone(original)),
  }));
  const fromSql = sql(
    results.map((r) => `select private.insight_evidence_preserved(${literal(original)}, ${literal(r.edited)});`).join("\n"),
  ).split("\n");

  it("returned one answer per case", () => {
    expect(fromSql).toHaveLength(EVIDENCE_CASES.length);
  });

  it.each(results.map((r, index) => [r.name, index] as const))("agrees on: %s", (_name, index) => {
    const { expected, edited } = results[index];
    const typescript = evidencePreserved(original, edited);
    const database = fromSql[index] === "t";
    expect(database, "SQL").toBe(expected);
    expect(typescript, "TypeScript").toBe(expected);
    expect(typescript).toBe(database);
  });
});

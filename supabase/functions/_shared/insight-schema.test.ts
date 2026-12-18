// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  buildInsightJsonSchema,
  INSIGHT_FIELDS,
  INSIGHT_FORMAT_NAME,
  ITEM_SECTIONS,
  LIMITS,
  MONTH_REGEX,
  SCORE_FIELDS,
} from "./insight-schema.ts";
import { validateInsightContent } from "./insight-validate.ts";
import { validContent } from "./testing/fixtures.ts";

type Schema = Record<string, unknown>;

// What OpenAI documents as supported for Structured Outputs (strict mode) on
// non-fine-tuned models. See README.md for the source.
const SUPPORTED_KEYWORDS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "description",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "pattern",
]);
const UNSUPPORTED_KEYWORDS = ["allOf", "not", "dependentRequired", "dependentSchemas", "if", "then", "else", "anyOf", "patternProperties", "$ref"];

function walk(schema: Schema, depth: number, visit: (node: Schema, depth: number) => void): void {
  visit(schema, depth);
  const properties = schema.properties as Record<string, Schema> | undefined;
  if (properties) for (const child of Object.values(properties)) walk(child, depth + 1, visit);
  if (schema.items) walk(schema.items as Schema, depth + 1, visit);
}

describe("buildInsightJsonSchema", () => {
  const schema = buildInsightJsonSchema() as Schema;

  it("is an object at the root (not anyOf), as strict mode requires", () => {
    expect(schema.type).toBe("object");
    expect(schema.anyOf).toBeUndefined();
  });

  it("has the same four top-level keys as the database CHECK on ai_insights.content", () => {
    expect(Object.keys(schema.properties as object).sort()).toEqual(
      ["improvementAreas", "nextMonthGoals", "strengths", "summary"],
    );
  });

  it("marks every property required and forbids extra keys on every object", () => {
    let objects = 0;
    walk(schema, 1, (node) => {
      if (node.type !== "object") return;
      objects += 1;
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as object).sort());
    });
    expect(objects).toBeGreaterThanOrEqual(6);
  });

  it("uses only keywords OpenAI documents as supported", () => {
    walk(schema, 1, (node) => {
      for (const key of Object.keys(node)) expect(SUPPORTED_KEYWORDS.has(key), key).toBe(true);
      for (const key of UNSUPPORTED_KEYWORDS) expect(key in node, key).toBe(false);
    });
  });

  it("stays inside the documented size limits (10 levels, 5000 properties, 1000 enum values)", () => {
    let deepest = 0;
    let properties = 0;
    let enumValues = 0;
    walk(schema, 1, (node, depth) => {
      deepest = Math.max(deepest, depth);
      properties += Object.keys((node.properties as object | undefined) ?? {}).length;
      enumValues += ((node.enum as unknown[] | undefined) ?? []).length;
    });
    expect(deepest).toBeLessThanOrEqual(10);
    expect(properties).toBeLessThan(5000);
    expect(enumValues).toBeLessThan(1000);
  });

  it("allows a nullable quote only as a type union with null", () => {
    const evidence = ((schema.properties as Record<string, Schema>).strengths.items as Schema).properties as Record<string, Schema>;
    const quote = ((evidence.evidence.items as Schema).properties as Record<string, Schema>).quote;
    expect(quote.type).toEqual(["string", "null"]);
  });

  it("restricts the evidence field to the four known fields and the month to YYYY-MM", () => {
    const evidence = ((schema.properties as Record<string, Schema>).strengths.items as Schema).properties as Record<string, Schema>;
    const entry = (evidence.evidence.items as Schema).properties as Record<string, Schema>;
    expect(entry.field.enum).toEqual([...INSIGHT_FIELDS]);
    expect(entry.month.pattern).toBe("^\\d{4}-(0[1-9]|1[0-2])$");
  });

  it("carries the same counts and lengths as LIMITS", () => {
    const properties = schema.properties as Record<string, Schema>;
    for (const section of ITEM_SECTIONS) {
      expect(properties[section].minItems).toBe(LIMITS[section].minItems);
      expect(properties[section].maxItems).toBe(LIMITS[section].maxItems);
    }
    expect((properties.summary as Schema).maxLength).toBe(LIMITS.summary.max);
  });

  it("has no numeric property at all: the AI can not be asked for a score", () => {
    walk(schema, 1, (node) => {
      const type = Array.isArray(node.type) ? node.type : [node.type];
      expect(type).not.toContain("number");
      expect(type).not.toContain("integer");
    });
  });

  it("has a format name OpenAI accepts", () => {
    expect(INSIGHT_FORMAT_NAME).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(buildInsightJsonSchema())).toBe(JSON.stringify(buildInsightJsonSchema()));
  });
});

describe("constants", () => {
  it("score fields are the feedback-free part of the evidence fields", () => {
    expect([...INSIGHT_FIELDS].filter((f) => !(SCORE_FIELDS as readonly string[]).includes(f))).toEqual(["feedback"]);
  });

  it("MONTH_REGEX accepts real months and rejects others", () => {
    for (const ok of ["2026-01", "2026-12", "1999-09"]) expect(MONTH_REGEX.test(ok), ok).toBe(true);
    for (const bad of ["2026-13", "2026-00", "26-01", "2026-1", "2026-01-01", " 2026-01", "2026/01", ""]) {
      expect(MONTH_REGEX.test(bad), bad).toBe(false);
    }
  });

  it("the largest legal content stays under the database size cap with room to spare", () => {
    // 20 000 bytes is the database limit; LIMITS.contentBytes is what we enforce.
    expect(LIMITS.contentBytes).toBeLessThan(20000);
  });

  it("a valid fixture passes the validator, so the fixtures and the schema agree", () => {
    expect(validateInsightContent(validContent()).ok).toBe(true);
  });
});

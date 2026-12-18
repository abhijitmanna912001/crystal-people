// The shape of an AI performance insight (content schema "insight-v1"), the
// limits every part of the system enforces, and the JSON Schema sent to OpenAI.
//
// The four top-level keys match the database CHECK on ai_insights.content
// exactly (summary, strengths, improvementAreas, nextMonthGoals). The schema
// carries NO score, rating or numeric field on purpose: the AI never assigns or
// restates performance scores.

export const INSIGHT_SCHEMA_VERSION = "insight-v1";

/** The review fields a piece of evidence can point at. */
export const INSIGHT_FIELDS = ["feedback", "output_quality", "attendance", "teamwork"] as const;
export type InsightField = (typeof INSIGHT_FIELDS)[number];

/** The three score fields. Evidence for these carries no quote. */
export const SCORE_FIELDS = ["output_quality", "attendance", "teamwork"] as const;
export type ScoreField = (typeof SCORE_FIELDS)[number];

/** A month key, "YYYY-MM". The same text is used in the review snapshot. */
export const MONTH_PATTERN = "^\\d{4}-(0[1-9]|1[0-2])$";
export const MONTH_REGEX = new RegExp(MONTH_PATTERN);

/**
 * One pointer back to the source: which month's review, which field of it, and,
 * for feedback only, the exact words relied on. A manager can open that review
 * and check the claim.
 */
export type EvidenceRef = {
  month: string;
  field: InsightField;
  /** Verbatim excerpt of that month's feedback. Null for the three score fields. */
  quote: string | null;
};

/** A strength or an improvement area. */
export type InsightItem = {
  title: string;
  detail: string;
  evidence: EvidenceRef[];
};

/** An action for next month. */
export type InsightGoal = {
  goal: string;
  rationale: string;
  successMeasure: string;
  evidence: EvidenceRef[];
};

export type InsightContent = {
  summary: string;
  strengths: InsightItem[];
  improvementAreas: InsightItem[];
  nextMonthGoals: InsightGoal[];
};

/** The sections that hold items, in the order they appear. */
export const ITEM_SECTIONS = ["strengths", "improvementAreas", "nextMonthGoals"] as const;
export type ItemSection = (typeof ITEM_SECTIONS)[number];

export const LIMITS = {
  summary: { max: 700 },
  strengths: { minItems: 2, maxItems: 4 },
  improvementAreas: { minItems: 1, maxItems: 4 },
  nextMonthGoals: { minItems: 2, maxItems: 4 },
  evidencePerItem: { min: 1, max: 3 },
  title: { max: 100 },
  detail: { max: 450 },
  goal: { max: 200 },
  rationale: { max: 350 },
  successMeasure: { max: 250 },
  quote: { max: 240 },
  /** A quote shorter than this is too weak to count as evidence, unless it is the whole feedback. */
  quoteMin: 8,
  /**
   * The whole serialized content, in UTF-8 bytes. The database refuses 20 000;
   * stopping lower leaves room, and makes the failure a clean validation issue.
   */
  contentBytes: 18000,
} as const;

/** Reviews the source snapshot may hold (the latest 12) and the minimum to generate. */
export const MAX_SOURCE_REVIEWS = 12;
export const MIN_SOURCE_REVIEWS = 2;

// ---------------------------------------------------------------------------
// The JSON Schema for OpenAI Structured Outputs (text.format, strict: true).
//
// Verified against OpenAI's Structured Outputs guide (see README.md): every
// property is "required", every object sets additionalProperties:false, a
// nullable value is `type: [..., "null"]`, and string/array limits
// (minLength, maxLength, pattern, minItems, maxItems) and `enum` are supported
// on non-fine-tuned models. Nesting depth here is 4 (limit 10).
// Our own validator re-checks everything: strict mode guarantees SHAPE, not
// truth, and the evidence rules need the source reviews.
// ---------------------------------------------------------------------------

type JsonSchema = Record<string, unknown>;

const evidenceSchema: JsonSchema = {
  type: "object",
  description:
    "One pointer to the source review. Use only a month and field that exist in the supplied review data.",
  properties: {
    month: {
      type: "string",
      pattern: MONTH_PATTERN,
      description: "The review month, YYYY-MM, exactly as given in the review data.",
    },
    field: {
      type: "string",
      enum: [...INSIGHT_FIELDS],
      description: "Which part of that month's review supports the claim.",
    },
    quote: {
      type: ["string", "null"],
      maxLength: LIMITS.quote.max,
      description:
        "For field 'feedback': an exact, contiguous excerpt of that month's feedback, copied word for word. For any other field: null.",
    },
  },
  required: ["month", "field", "quote"],
  additionalProperties: false,
};

const evidenceListSchema: JsonSchema = {
  type: "array",
  minItems: LIMITS.evidencePerItem.min,
  maxItems: LIMITS.evidencePerItem.max,
  items: evidenceSchema,
};

function textSchema(max: number, description: string): JsonSchema {
  return { type: "string", minLength: 1, maxLength: max, description };
}

const itemSchema = (what: string): JsonSchema => ({
  type: "object",
  properties: {
    title: textSchema(LIMITS.title.max, `A short title for the ${what}.`),
    detail: textSchema(
      LIMITS.detail.max,
      `What the reviews show about this ${what}. Plain text. Do not state any numeric score or rating.`,
    ),
    evidence: evidenceListSchema,
  },
  required: ["title", "detail", "evidence"],
  additionalProperties: false,
});

/** The schema object OpenAI receives as text.format.schema. */
export function buildInsightJsonSchema(): JsonSchema {
  return {
    type: "object",
    properties: {
      summary: textSchema(
        LIMITS.summary.max,
        "An overall summary of the employee's performance across the supplied months. Plain text. Do not state any numeric score or rating.",
      ),
      strengths: {
        type: "array",
        minItems: LIMITS.strengths.minItems,
        maxItems: LIMITS.strengths.maxItems,
        items: itemSchema("strength"),
      },
      improvementAreas: {
        type: "array",
        minItems: LIMITS.improvementAreas.minItems,
        maxItems: LIMITS.improvementAreas.maxItems,
        items: itemSchema("improvement area"),
      },
      nextMonthGoals: {
        type: "array",
        minItems: LIMITS.nextMonthGoals.minItems,
        maxItems: LIMITS.nextMonthGoals.maxItems,
        items: {
          type: "object",
          properties: {
            goal: textSchema(LIMITS.goal.max, "One concrete action for next month."),
            rationale: textSchema(
              LIMITS.rationale.max,
              "Why this goal follows from the reviews. Plain text. Do not state any numeric score or rating.",
            ),
            successMeasure: textSchema(
              LIMITS.successMeasure.max,
              "How the manager can tell next month that the goal was met, without using a numeric score or rating.",
            ),
            evidence: evidenceListSchema,
          },
          required: ["goal", "rationale", "successMeasure", "evidence"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "strengths", "improvementAreas", "nextMonthGoals"],
    additionalProperties: false,
  };
}

/** The name OpenAI shows for the format (letters, digits, underscores, dashes). */
export const INSIGHT_FORMAT_NAME = "performance_insight";

// Shape and text validation for insight content.
//
// ONE implementation, used for model output (Edge Function) and for manager
// edits (Next.js, later), so the browser, the server and the model are held to
// the same rules. It returns a NORMALIZED COPY (free text with whitespace
// collapsed) and never mutates its input. Findings name codes and paths only,
// never the content.
//
// Free-text fields (summary, titles, details, goals, rationales, success
// measures) additionally must be plain prose: no markup, links, email
// addresses, and no numeric rating claims. Evidence quotes are verbatim
// excerpts of what the manager wrote, so they are exempt from the prose
// rules (a manager may well have written "4/5" in a review); they still may
// not contain control characters and are checked against the source reviews in
// evidence.ts.

import {
  INSIGHT_FIELDS,
  ITEM_SECTIONS,
  LIMITS,
  MONTH_REGEX,
  type EvidenceRef,
  type InsightContent,
  type InsightField,
  type InsightGoal,
  type InsightItem,
  type ItemSection,
} from "./insight-schema.ts";
import { issue, MAX_ISSUES, type Issue } from "./issues.ts";
import { err, ok, type Result } from "./result.ts";
import { collapseWhitespace, hasStrippableCharacters } from "./text.ts";

// ---------------------------------------------------------------------------
// Prose rules. Each pattern is documented, because a pattern that is too narrow
// lets a claim through and one that is too wide costs a repair attempt.
// ---------------------------------------------------------------------------

/** Angle brackets: HTML, and anything that could become HTML. */
const MARKUP_PATTERNS: RegExp[] = [
  /[<>]/,
  // Markdown: code spans, bold, underline-bold, strike, links and images, headings.
  /`/,
  /\*\*/,
  /__/,
  /~~/,
  /\]\(/,
  /(^|\n)\s*#{1,6}\s/,
];

/** Web and other URI schemes, and bare "www." hosts. */
const URL_PATTERNS: RegExp[] = [/\b(?:https?|ftp|file|data|javascript|mailto):/i, /\bwww\./i];

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * Numeric rating claims. Performance scores belong to the manager. Prose may
 * describe a trend in words, but must not state a score or a rating. These
 * catch the common ways of writing one:
 *   "4/5", "3.5 out of 5"            a fraction of the scale
 *   "scored 4", "a rating of 3"      a score word followed closely by a 1-5 value
 *   "rated ... 5"                    likewise
 *   "4 stars"                        star ratings
 *   "average of 4", "mean ... 3.5"   averages
 * Each also catches the value written as a word ("four out of five", "rated
 * five"), because a digits-only rule is trivial to get around.
 * They deliberately do NOT catch a number that is not tied to a rating word
 * ("completed 5 tasks"), so ordinary counts stay legal. They can reject a
 * harmless sentence such as "scored well in 3 reviews"; that costs one repair
 * attempt, which is the safer failure.
 */
// A value on the 1-5 scale, as a digit ("4", "3.5") or a word ("four").
const SCALE_VALUE = String.raw`(?:[1-5](?:\.\d+)?|one|two|three|four|five)`;
const RATING_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b${SCALE_VALUE}\s*(?:\/|out of)\s*(?:5|five)\b`, "i"),
  new RegExp(String.raw`\b(?:score[sd]?|scoring|rated|ratings?)\b[^.;:!?]{0,24}?\b${SCALE_VALUE}\b`, "i"),
  new RegExp(String.raw`\b${SCALE_VALUE}\s*-?\s*stars?\b`, "i"),
  new RegExp(String.raw`\b(?:average|mean)\b[^.;:!?]{0,24}?\b${SCALE_VALUE}\b`, "i"),
];

/** Findings for one prose string. Exported so other callers can reuse the exact rules. */
export function proseProblems(text: string): Issue["code"][] {
  const found: Issue["code"][] = [];
  if (hasStrippableCharacters(text)) found.push("control_characters");
  if (MARKUP_PATTERNS.some((p) => p.test(text))) found.push("markup_not_allowed");
  if (URL_PATTERNS.some((p) => p.test(text))) found.push("url_not_allowed");
  if (EMAIL_PATTERN.test(text)) found.push("email_not_allowed");
  if (RATING_PATTERNS.some((p) => p.test(text))) found.push("numeric_rating_claim");
  return found;
}

// ---------------------------------------------------------------------------
// Walking the structure
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Collects findings up to MAX_ISSUES, so a hostile input stays cheap. */
class Collector {
  readonly issues: Issue[] = [];
  add(code: Issue["code"], path: string): void {
    if (this.issues.length < MAX_ISSUES) this.issues.push(issue(code, path));
  }
}

/** Checks the object has exactly these keys. Returns false if it can not be read further. */
function exactKeys(value: unknown, keys: readonly string[], path: string, out: Collector): value is Record<string, unknown> {
  if (!isRecord(value)) {
    out.add("not_an_object", path);
    return false;
  }
  for (const key of keys) if (!(key in value)) out.add("missing_key", `${path}.${key}`.replace(/^\./, ""));
  // The path is the PARENT object. The key's own name is model-controlled text,
  // and paths are shown to the model again in a repair prompt, so it is never
  // copied into a finding.
  for (const key of Object.keys(value)) if (!keys.includes(key)) out.add("unexpected_key", path);
  return keys.every((key) => key in value);
}

/** A prose field: a string, 1..max characters after cleaning, and plain prose. Returns the cleaned text. */
function proseField(value: unknown, max: number, path: string, out: Collector): string {
  if (typeof value !== "string") {
    out.add("wrong_type", path);
    return "";
  }
  for (const code of proseProblems(value)) out.add(code, path);
  const cleaned = collapseWhitespace(value);
  if (cleaned.length === 0) out.add("empty_text", path);
  if (cleaned.length > max) out.add("text_too_long", path);
  return cleaned;
}

function evidenceList(value: unknown, path: string, out: Collector): EvidenceRef[] {
  if (!Array.isArray(value)) {
    out.add("wrong_type", path);
    return [];
  }
  if (value.length < LIMITS.evidencePerItem.min) out.add("too_few_items", path);
  if (value.length > LIMITS.evidencePerItem.max) out.add("too_many_items", path);

  const refs: EvidenceRef[] = [];
  value.slice(0, LIMITS.evidencePerItem.max + 1).forEach((entry, index) => {
    const at = `${path}[${index}]`;
    if (!exactKeys(entry, ["month", "field", "quote"], at, out)) return;
    const { month, field, quote } = entry;

    if (typeof month !== "string" || !MONTH_REGEX.test(month)) out.add("invalid_month", `${at}.month`);
    if (typeof field !== "string" || !(INSIGHT_FIELDS as readonly string[]).includes(field)) {
      out.add("invalid_field", `${at}.field`);
    }

    let cleanedQuote: string | null = null;
    if (quote === null) {
      cleanedQuote = null;
    } else if (typeof quote !== "string") {
      out.add("invalid_quote", `${at}.quote`);
    } else {
      if (hasStrippableCharacters(quote)) out.add("control_characters", `${at}.quote`);
      cleanedQuote = collapseWhitespace(quote);
      if (cleanedQuote.length === 0) out.add("invalid_quote", `${at}.quote`);
      if (cleanedQuote.length > LIMITS.quote.max) out.add("text_too_long", `${at}.quote`);
    }

    refs.push({
      month: typeof month === "string" ? month : "",
      field: (typeof field === "string" ? field : "feedback") as InsightField,
      quote: cleanedQuote,
    });
  });
  return refs;
}

function itemList<T extends InsightItem | InsightGoal>(
  value: unknown,
  section: ItemSection,
  out: Collector,
): T[] {
  const limits = LIMITS[section];
  if (!Array.isArray(value)) {
    out.add("wrong_type", section);
    return [];
  }
  if (value.length < limits.minItems) out.add("too_few_items", section);
  if (value.length > limits.maxItems) out.add("too_many_items", section);

  const items: T[] = [];
  value.slice(0, limits.maxItems + 1).forEach((entry, index) => {
    const at = `${section}[${index}]`;
    if (section === "nextMonthGoals") {
      if (!exactKeys(entry, ["goal", "rationale", "successMeasure", "evidence"], at, out)) return;
      items.push({
        goal: proseField(entry.goal, LIMITS.goal.max, `${at}.goal`, out),
        rationale: proseField(entry.rationale, LIMITS.rationale.max, `${at}.rationale`, out),
        successMeasure: proseField(entry.successMeasure, LIMITS.successMeasure.max, `${at}.successMeasure`, out),
        evidence: evidenceList(entry.evidence, `${at}.evidence`, out),
      } as T);
    } else {
      if (!exactKeys(entry, ["title", "detail", "evidence"], at, out)) return;
      items.push({
        title: proseField(entry.title, LIMITS.title.max, `${at}.title`, out),
        detail: proseField(entry.detail, LIMITS.detail.max, `${at}.detail`, out),
        evidence: evidenceList(entry.evidence, `${at}.evidence`, out),
      } as T);
    }
  });
  return items;
}

const utf8 = new TextEncoder();

/**
 * Validates the SHAPE and TEXT of insight content, from model output or from a
 * manager's edit. It does not look at the source reviews; evidence.ts does.
 * On success, returns a normalized copy.
 */
export function validateInsightContent(raw: unknown): Result<InsightContent, Issue[]> {
  const out = new Collector();
  if (!exactKeys(raw, ["summary", "strengths", "improvementAreas", "nextMonthGoals"], "", out)) {
    return err(out.issues);
  }

  const content: InsightContent = {
    summary: proseField(raw.summary, LIMITS.summary.max, "summary", out),
    strengths: itemList<InsightItem>(raw.strengths, "strengths", out),
    improvementAreas: itemList<InsightItem>(raw.improvementAreas, "improvementAreas", out),
    nextMonthGoals: itemList<InsightGoal>(raw.nextMonthGoals, "nextMonthGoals", out),
  };

  if (out.issues.length === 0 && utf8.encode(JSON.stringify(content)).length > LIMITS.contentBytes) {
    out.add("content_too_large", "");
  }
  return out.issues.length === 0 ? ok(content) : err(out.issues);
}

/** The item sections of a content object, for callers that walk every evidence reference. */
export function eachEvidence(
  content: InsightContent,
  visit: (ref: EvidenceRef, path: string) => void,
): void {
  for (const section of ITEM_SECTIONS) {
    content[section].forEach((item, index) => {
      item.evidence.forEach((ref, evidenceIndex) => {
        visit(ref, `${section}[${index}].evidence[${evidenceIndex}]`);
      });
    });
  }
}

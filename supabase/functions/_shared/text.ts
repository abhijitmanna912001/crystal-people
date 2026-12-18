// Text cleaning shared by the prompt builder, the evidence checker and the
// validators, so that they ALL agree on what a piece of review text "is".
//
// The agreed normalization has two steps, applied to BOTH sides of a comparison:
//   1. Remove control and invisible characters (see isStrippableCodePoint).
//      Without this, text the model was shown could differ from the stored
//      review by a character nobody can see, and a verbatim quote would fail
//      to match, or worse, hidden characters could carry instructions.
//   2. Collapse every run of whitespace (spaces, tabs, line breaks, NBSP,
//      U+2028/2029) into one space and trim the ends.
// Nothing else changes: case, punctuation and accents are compared exactly. A
// quote is only valid if, after this cleaning, it is a contiguous piece of the
// cleaned feedback.

/**
 * Control and invisible code points: C0 controls except tab, line feed, vertical
 * tab, form feed and carriage return (those are whitespace and are collapsed);
 * DEL and the C1 controls; soft hyphen; zero-width characters and the
 * left-to-right / right-to-left marks; bidirectional embedding and isolate
 * controls; word joiner and invisible operators; and the byte order mark.
 * Written as code-point ranges (not a regular expression) so no control
 * character appears in source.
 */
export function isStrippableCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0000 && cp <= 0x0008) ||
    (cp >= 0x000e && cp <= 0x001f) ||
    (cp >= 0x007f && cp <= 0x009f) ||
    cp === 0x00ad ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** True when the text contains a control or invisible character. */
export function hasStrippableCharacters(text: string): boolean {
  for (const ch of text) {
    if (isStrippableCodePoint(ch.codePointAt(0) as number)) return true;
  }
  return false;
}

/** The text without control and invisible characters. */
export function stripStrippableCharacters(text: string): string {
  let out = "";
  for (const ch of text) {
    if (!isStrippableCodePoint(ch.codePointAt(0) as number)) out += ch;
  }
  return out;
}

/** Collapses every whitespace run to one space and trims both ends. */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The agreed normalization: strip control/invisible characters, then collapse whitespace. */
export function cleanText(text: string): string {
  return collapseWhitespace(stripStrippableCharacters(text));
}

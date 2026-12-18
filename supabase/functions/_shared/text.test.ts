// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  cleanText,
  collapseWhitespace,
  hasStrippableCharacters,
  isStrippableCodePoint,
  stripStrippableCharacters,
} from "./text.ts";

describe("collapseWhitespace", () => {
  it("collapses runs of spaces, tabs and line breaks to one space and trims", () => {
    expect(collapseWhitespace("  a \t b\n\n c\r\n d  ")).toBe("a b c d");
  });

  it("treats NBSP and the Unicode line and paragraph separators as whitespace", () => {
    expect(collapseWhitespace("a\u00a0\u00a0b\u2028c\u2029d")).toBe("a b c d");
  });

  it("leaves case, punctuation and accents alone", () => {
    expect(collapseWhitespace("Café, déjà vu.")).toBe("Café, déjà vu.");
  });
});

describe("control and invisible characters", () => {
  const strippable: Array<[string, number]> = [
    ["NUL", 0x0000],
    ["bell", 0x0007],
    ["escape", 0x001b],
    ["DEL", 0x007f],
    ["C1 control", 0x0090],
    ["soft hyphen", 0x00ad],
    ["zero width space", 0x200b],
    ["zero width joiner", 0x200d],
    ["left-to-right mark", 0x200e],
    ["right-to-left override", 0x202e],
    ["word joiner", 0x2060],
    ["bidi isolate", 0x2066],
    ["byte order mark", 0xfeff],
  ];

  it.each(strippable)("%s is strippable", (_name, cp) => {
    expect(isStrippableCodePoint(cp)).toBe(true);
  });

  it.each([
    ["tab", 0x0009],
    ["line feed", 0x000a],
    ["carriage return", 0x000d],
    ["space", 0x0020],
    ["letter", 0x0041],
    ["NBSP", 0x00a0],
    ["emoji", 0x1f600],
  ])("%s is not strippable", (_name, cp) => {
    expect(isStrippableCodePoint(cp)).toBe(false);
  });

  it("strips them from text and reports them", () => {
    const text = `Good\u200b work\u202e!\u0000`;
    expect(hasStrippableCharacters(text)).toBe(true);
    expect(stripStrippableCharacters(text)).toBe("Good work!");
    expect(hasStrippableCharacters("Good work!")).toBe(false);
  });

  it("keeps astral characters intact", () => {
    expect(stripStrippableCharacters("ok \u{1F600} fine")).toBe("ok \u{1F600} fine");
  });
});

describe("cleanText (the agreed normalization)", () => {
  it("strips invisible characters first, then collapses whitespace", () => {
    expect(cleanText("  Needs\u200b  to\nask\u00a0for help \u202e ")).toBe("Needs to ask for help");
  });

  it("is idempotent", () => {
    const once = cleanText("a\u200b \n b\t c");
    expect(cleanText(once)).toBe(once);
  });

  it("does not change case", () => {
    expect(cleanText("Documented")).not.toBe(cleanText("documented"));
  });

  it("makes text with and without hidden characters compare equal", () => {
    expect(cleanText("verb\u200batim quote")).toBe(cleanText("verbatim   quote"));
  });
});

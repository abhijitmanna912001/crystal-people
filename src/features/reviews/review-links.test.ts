import { describe, expect, it } from "vitest";

import { employeeHref, parseSavedParams, reviewHref, savedHref } from "./review-links";

const ID = "e0000000-0000-4000-8000-000000000013";

describe("links", () => {
  it("builds the employee and review routes", () => {
    expect(employeeHref(ID)).toBe(`/manager/employees/${ID}`);
    expect(reviewHref(ID, "2026-03")).toBe(`/manager/employees/${ID}/review/2026-03`);
  });

  it("builds the confirmation URL from a word and a month only", () => {
    expect(savedHref(ID, { mode: "created", month: "2026-12" })).toBe(`/manager/employees/${ID}?saved=created&month=2026-12`);
    expect(savedHref(ID, { mode: "edited", month: "2026-01" })).toBe(`/manager/employees/${ID}?saved=edited&month=2026-01`);
  });
});

describe("parseSavedParams (the URL is untrusted)", () => {
  it("reads a created and an edited confirmation", () => {
    expect(parseSavedParams({ saved: "created", month: "2026-12" })).toEqual({ mode: "created", month: "2026-12" });
    expect(parseSavedParams({ saved: "edited", month: "2026-03" })).toEqual({ mode: "edited", month: "2026-03" });
  });

  it("round-trips with savedHref", () => {
    const url = new URL(savedHref(ID, { mode: "edited", month: "2026-07" }), "http://localhost");
    expect(parseSavedParams(Object.fromEntries(url.searchParams))).toEqual({ mode: "edited", month: "2026-07" });
  });

  it.each([
    ["no parameters", {}],
    ["only the word", { saved: "created" }],
    ["only the month", { month: "2026-12" }],
    ["an unknown word", { saved: "deleted", month: "2026-12" }],
    ["markup as the word", { saved: "<script>alert(1)</script>", month: "2026-12" }],
    ["a capitalised word", { saved: "Created", month: "2026-12" }],
    ["a malformed month", { saved: "created", month: "2026-13" }],
    ["a month with markup", { saved: "created", month: "<b>2026-12</b>" }],
    ["a month with a day", { saved: "created", month: "2026-12-01" }],
    ["repeated words", { saved: ["created", "edited"], month: "2026-12" }],
    ["repeated months", { saved: "created", month: ["2026-12", "2026-11"] }],
    ["undefined values", { saved: undefined, month: undefined }],
  ])("ignores %s", (_name, params) => {
    expect(parseSavedParams(params)).toBeNull();
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";

import { API_ERROR_CODES, parseGenerateReply } from "./generate-contract.ts";

const ID = "66666666-6666-4666-8666-666666666666";

describe("parseGenerateReply: successes", () => {
  it("reads a created draft (201, cached false)", () => {
    expect(parseGenerateReply(201, { insightId: ID, cached: false, requestId: "r" })).toEqual({ kind: "created", insightId: ID });
  });

  it("reads a cached result (200, cached true)", () => {
    expect(parseGenerateReply(200, { insightId: ID, cached: true })).toEqual({ kind: "cached", insightId: ID });
  });

  it("lower-cases the id", () => {
    expect(parseGenerateReply(201, { insightId: ID.toUpperCase(), cached: false })).toEqual({ kind: "created", insightId: ID });
  });

  it.each([
    ["201 with cached true", 201, { insightId: ID, cached: true }],
    ["200 with cached false", 200, { insightId: ID, cached: false }],
    ["a missing cached flag", 201, { insightId: ID }],
    ["a cached flag that is a string", 201, { insightId: ID, cached: "false" }],
    ["no insight id", 201, { cached: false }],
    ["an id that is not a UUID", 201, { insightId: "x", cached: false }],
    ["an id that is a number", 201, { insightId: 7, cached: false }],
    ["an id carrying a path", 201, { insightId: `${ID}/../x`, cached: false }],
  ])("does not trust %s", (_name, status, body) => {
    expect(parseGenerateReply(status, body)).toEqual({ kind: "bad_reply" });
  });
});

describe("parseGenerateReply: errors", () => {
  it.each(API_ERROR_CODES)("reads the code %s", (code) => {
    const reply = parseGenerateReply(code === "rate_limited" ? 429 : 500, { error: code });
    expect(reply).toEqual({ kind: "error", code, reason: null, retryAfterSeconds: null });
  });

  it("reads a rate limit with its reason and wait", () => {
    expect(parseGenerateReply(429, { error: "rate_limited", reason: "cooldown", retryAfterSeconds: 42 })).toEqual({
      kind: "error",
      code: "rate_limited",
      reason: "cooldown",
      retryAfterSeconds: 42,
    });
    expect(parseGenerateReply(429, { error: "rate_limited", reason: "daily_cap" })).toMatchObject({ reason: "daily_cap", retryAfterSeconds: null });
  });

  it("ignores a reason on any other error", () => {
    expect(parseGenerateReply(409, { error: "generation_in_progress", reason: "cooldown" })).toMatchObject({ reason: null });
  });

  it.each([0, -1, 1.5, 3601, "30", null, Number.NaN])("drops a retry wait of %j", (seconds) => {
    expect(parseGenerateReply(429, { error: "rate_limited", reason: "cooldown", retryAfterSeconds: seconds })).toMatchObject({ retryAfterSeconds: null });
  });

  it("drops an unknown reason", () => {
    expect(parseGenerateReply(429, { error: "rate_limited", reason: "because" })).toMatchObject({ reason: null });
  });

  it.each([
    ["an unknown code", 500, { error: "database_exploded" }],
    ["a code that is not text", 500, { error: 500 }],
    ["no code", 500, {}],
    ["a success status with an error body", 200, { error: "forbidden" }],
    ["a 3xx", 302, { error: "forbidden" }],
    ["a 1xx", 100, { error: "forbidden" }],
  ])("does not trust %s", (_name, status, body) => {
    expect(parseGenerateReply(status, body)).toEqual({ kind: "bad_reply" });
  });

  it.each([null, undefined, "text", 5, [], true])("does not trust a body of %j", (body) => {
    expect(parseGenerateReply(500, body)).toEqual({ kind: "bad_reply" });
    expect(parseGenerateReply(201, body)).toEqual({ kind: "bad_reply" });
  });

  it("never carries anything from the body except the fields it reads", () => {
    const reply = parseGenerateReply(500, { error: "internal_error", message: "SECRET", stack: "at x", detail: { sql: "SELECT" } });
    expect(JSON.stringify(reply)).not.toMatch(/SECRET|stack|SELECT/);
  });
});

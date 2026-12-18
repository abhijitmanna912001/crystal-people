import { describe, expect, it } from "vitest";
import { COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS } from "@insight-shared/generation-limits.ts";
import { buildGenerationState, failureText } from "./generation-status";
import type { GenerationStatusRow } from "./queries";

const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
function row(overrides: Partial<GenerationStatusRow> = {}): GenerationStatusRow {
  return {
    serverNow: new Date(NOW).toISOString(),
    lastStartedAt: null,
    lastStatus: null,
    lastErrorCode: null,
    lastInputTokens: null,
    lastOutputTokens: null,
    lastLatencyMs: null,
    lastProviderRequests: null,
    runningSince: null,
    attempts24h: 0,
    inputTokens24h: 0,
    outputTokens24h: 0,
    providerRequests24h: 0,
    failed24h: 0,
    ...overrides,
  };
}

describe("the agreed limits", () => {
  it("are 60 s, 30 a day and 180 s: changing one is a deliberate edit of one file", () => {
    expect([COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS]).toEqual([60, 30, 180]);
  });
});

describe("nothing known", () => {
  it("blocks nothing and shows nothing in progress when the status could not be read", () => {
    const state = buildGenerationState(null);
    expect(state).toMatchObject({ phase: "idle", cooldownSeconds: 0, capReached: false, last: null, attemptsToday: 0, dailyCap: DAILY_CAP, remainingToday: DAILY_CAP });
  });
  it("an employee with no runs is idle", () => {
    expect(buildGenerationState(row())).toMatchObject({ phase: "idle", cooldownSeconds: 0, last: null });
  });
});

describe("a run in progress", () => {
  it("is running while it is younger than the limit, with the time it has left", () => {
    const state = buildGenerationState(row({ runningSince: ago(20), lastStartedAt: ago(20), lastStatus: "running" }));
    expect(state).toMatchObject({ phase: "running", runningForSeconds: 20, expiresInSeconds: STALE_RUN_SECONDS - 20 });
    expect(state.last?.outcome).toBe("running");
  });
  it(`is still running at exactly ${STALE_RUN_SECONDS} seconds (the database recovers only an OLDER run)`, () => {
    expect(buildGenerationState(row({ runningSince: ago(STALE_RUN_SECONDS), lastStartedAt: ago(STALE_RUN_SECONDS), lastStatus: "running" })).phase).toBe("running");
  });
  it(`is expired just past ${STALE_RUN_SECONDS} seconds: not shown as running, described as stopped`, () => {
    const state = buildGenerationState(row({ runningSince: ago(STALE_RUN_SECONDS + 1), lastStartedAt: ago(STALE_RUN_SECONDS + 1), lastStatus: "running" }));
    expect(state.phase).toBe("expired");
    expect(state.expiresInSeconds).toBe(0);
    expect(state.last).toMatchObject({ outcome: "stopped", explanation: "It did not finish within 3 minutes and was stopped." });
  });
  it("never reports a zero wait while running", () => {
    expect(buildGenerationState(row({ runningSince: ago(179.9), lastStartedAt: ago(179.9), lastStatus: "running" })).expiresInSeconds).toBe(1);
  });
  it("an unreadable timestamp is not treated as running", () => {
    expect(buildGenerationState(row({ runningSince: "not a date" })).phase).toBe("idle");
  });
});

describe("the cooldown", () => {
  it.each([
    [0, COOLDOWN_SECONDS],
    [10, 50],
    [59, 1],
    [59.5, 1],
  ])("%s seconds after a run started, %s seconds remain", (age, left) => {
    expect(buildGenerationState(row({ lastStartedAt: ago(age), lastStatus: "failed", lastErrorCode: "http_5xx" })).cooldownSeconds).toBe(left);
  });
  it.each([60, 61, 3600])("is over %s seconds after a run started", (age) => {
    expect(buildGenerationState(row({ lastStartedAt: ago(age), lastStatus: "succeeded" })).cooldownSeconds).toBe(0);
  });
  it("applies after a failed run exactly as after a successful one", () => {
    const failed = buildGenerationState(row({ lastStartedAt: ago(5), lastStatus: "failed", lastErrorCode: "model_refusal" }));
    const done = buildGenerationState(row({ lastStartedAt: ago(5), lastStatus: "succeeded" }));
    expect(failed.cooldownSeconds).toBe(done.cooldownSeconds);
  });
  it("uses the database's clock, not the browser's", () => {
    // `serverNow` is the only clock read: the same row gives the same answer whenever it is built.
    const a = buildGenerationState(row({ lastStartedAt: ago(10), lastStatus: "succeeded" }));
    const b = buildGenerationState(row({ lastStartedAt: ago(10), lastStatus: "succeeded" }));
    expect(a).toEqual(b);
    expect(a.asOf).toBe(new Date(NOW).toISOString());
  });
});

describe("the daily allowance", () => {
  it.each([
    [0, DAILY_CAP, false],
    [DAILY_CAP - 1, 1, false],
    [DAILY_CAP, 0, true],
    [DAILY_CAP + 3, 0, true],
  ])("with %s attempts, %s are left and reached is %s", (attempts, left, reached) => {
    const state = buildGenerationState(row({ attempts24h: attempts }));
    expect(state.remainingToday).toBe(left);
    expect(state.capReached).toBe(reached);
    expect(state.dailyCap).toBe(DAILY_CAP);
  });
  it("carries the day's token, request and failure counts, and nothing else", () => {
    const state = buildGenerationState(row({ inputTokens24h: 12000, outputTokens24h: 3400, providerRequests24h: 7, failed24h: 2 }));
    expect(state.usage).toEqual({ inputTokens: 12000, outputTokens: 3400, providerRequests: 7, failed: 2 });
  });
});

describe("the last attempt", () => {
  it("a success carries its usage and no explanation", () => {
    const state = buildGenerationState(
      row({ lastStartedAt: ago(300), lastStatus: "succeeded", lastInputTokens: 900, lastOutputTokens: 700, lastLatencyMs: 4200, lastProviderRequests: 1 }),
    );
    expect(state.last).toEqual({ outcome: "succeeded", explanation: null, startedAt: ago(300), inputTokens: 900, outputTokens: 700, latencyMs: 4200, providerRequests: 1 });
  });
  it("a failure is explained in a fixed sentence", () => {
    const state = buildGenerationState(row({ lastStartedAt: ago(300), lastStatus: "failed", lastErrorCode: "http_5xx" }));
    expect(state.last).toMatchObject({ outcome: "failed", explanation: "The AI service was not available." });
  });
  it("an abandoned run is 'stopped', not 'failed'", () => {
    const state = buildGenerationState(row({ lastStartedAt: ago(500), lastStatus: "failed", lastErrorCode: "run_abandoned" }));
    expect(state.last?.outcome).toBe("stopped");
  });
});

describe("failureText", () => {
  it.each([
    ["model_refusal", "The AI's answer did not pass the automatic checks."],
    ["invalid_json", "The AI's answer did not pass the automatic checks."],
    ["http_429", "The AI service was not available."],
    ["request_timeout", "The AI service was not available."],
    ["deadline_exceeded", "It took too long to finish, so nothing was saved."],
    ["source_changed", "A review changed while it was being generated, so nothing was saved."],
    ["run_abandoned", "It did not finish within 3 minutes and was stopped."],
    ["http_401", "AI insights are not set up correctly. Ask your administrator."],
    ["http_403", "AI insights are not set up correctly. Ask your administrator."],
    ["invalid_model_config", "AI insights are not set up correctly. Ask your administrator."],
    ["invalid_base_url", "AI insights are not set up correctly. Ask your administrator."],
  ])("%s", (code, text) => {
    expect(failureText(code)).toBe(text);
  });
  it.each([null, "", "something_new", "__proto__", "constructor", "toString", "SELECT * FROM x"])("gives a generic sentence for %j, never the code", (code) => {
    expect(failureText(code)).toBe("It did not complete.");
  });
});

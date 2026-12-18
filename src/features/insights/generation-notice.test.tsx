import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildGenerationState } from "./generation-status";
import { GenerationNotice } from "./generation-notice";
import type { GenerationStatusRow } from "./queries";

const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const row = (overrides: Partial<GenerationStatusRow> = {}): GenerationStatusRow => ({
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
});
const show = (overrides: Partial<GenerationStatusRow> = {}) => render(<GenerationNotice generation={buildGenerationState(row(overrides))} />);

describe("a run in progress", () => {
  it("is shown, with how long it has run", () => {
    show({ runningSince: ago(25), lastStartedAt: ago(25), lastStatus: "running" });
    expect(screen.getByTestId("generation-running")).toHaveTextContent(/being generated.*started 25 seconds ago/);
    expect(screen.queryByTestId("generation-failed")).not.toBeInTheDocument();
  });
  it("is NOT shown as running once it is past the limit: it says the attempt did not finish", () => {
    show({ runningSince: ago(200), lastStartedAt: ago(200), lastStatus: "running" });
    expect(screen.queryByTestId("generation-running")).not.toBeInTheDocument();
    expect(screen.getByTestId("generation-failed")).toHaveTextContent(/did not finish\..*stopped/);
  });
  it("is not shown when the last run failed", () => {
    show({ lastStartedAt: ago(90), lastStatus: "failed", lastErrorCode: "http_5xx" });
    expect(screen.queryByTestId("generation-running")).not.toBeInTheDocument();
  });
});

describe("a failed attempt", () => {
  it("says what happened in fixed words, and that it counts", () => {
    show({ lastStartedAt: ago(90), lastStatus: "failed", lastErrorCode: "model_refusal" });
    expect(screen.getByTestId("generation-failed")).toHaveTextContent("The last attempt failed. The AI's answer did not pass the automatic checks. It counts towards today's limit. You can try again.");
  });
  it("says 'shortly' while the cooldown is still running", () => {
    show({ lastStartedAt: ago(10), lastStatus: "failed", lastErrorCode: "http_5xx" });
    expect(screen.getByTestId("generation-failed")).toHaveTextContent("You can try again shortly.");
  });
  it("shows nothing for a successful last run", () => {
    show({ lastStartedAt: ago(90), lastStatus: "succeeded" });
    expect(screen.queryByTestId("generation-failed")).not.toBeInTheDocument();
  });
  it("never shows a stored code or any text from the database", () => {
    show({ lastStartedAt: ago(90), lastStatus: "failed", lastErrorCode: "SECRET_row_text_from_provider" });
    expect(document.body).not.toHaveTextContent("SECRET_row_text_from_provider");
    expect(screen.getByTestId("generation-failed")).toHaveTextContent("It did not complete.");
  });
});

describe("usage details", () => {
  it("shows the day's attempts, tokens, requests and the last attempt's timings", () => {
    show({
      attempts24h: 4,
      failed24h: 1,
      inputTokens24h: 12345,
      outputTokens24h: 2345,
      providerRequests24h: 6,
      lastStartedAt: ago(3600),
      lastStatus: "succeeded",
      lastInputTokens: 900,
      lastOutputTokens: 700,
      lastLatencyMs: 4200,
      lastProviderRequests: 2,
    });
    const usage = screen.getByTestId("generation-usage");
    expect(within(usage).getByText("Generation usage: 4 of 30 today")).toBeInTheDocument();
    expect(usage).toHaveTextContent("4 of 30 (26 left, 1 failed)");
    expect(usage).toHaveTextContent("12,345 in, 2,345 out");
    expect(usage).toHaveTextContent("Requests to the AI service6");
    expect(usage).toHaveTextContent("saved, 4.2 s, 2 requests, 900 in / 700 out");
    expect(usage).toHaveTextContent("Counts, tokens and timings only.");
  });
  it("is closed by default, so it does not crowd the panel", () => {
    show();
    expect(screen.getByTestId("generation-usage")).not.toHaveAttribute("open");
  });
  it("shows no last-attempt line for an employee with no runs", () => {
    show();
    expect(screen.getByTestId("generation-usage")).not.toHaveTextContent("Last attempt");
  });
});

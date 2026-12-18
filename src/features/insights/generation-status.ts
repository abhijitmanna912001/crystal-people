// What the manager's panel says about generation: whether a run is going, whether
// the last one failed, how long until the cooldown ends, and how much of the day's
// allowance is used. Pure: no React, no I/O.
//
// Every figure comes from the DATABASE's clock (the status row carries `serverNow`),
// so a manager's wrong computer clock changes nothing, and the numbers are the
// ones the database itself enforces (_shared/generation-limits.ts).
//
// Wording rule: nothing here is ever the text of an error, a prompt or a review.
// A run's stored error_code is a short machine code, and it is mapped to a fixed
// sentence below. An unknown code gets a generic sentence.
import { COOLDOWN_SECONDS, DAILY_CAP, STALE_RUN_SECONDS } from "@insight-shared/generation-limits.ts";
import type { GenerationStatusRow } from "./queries";

export type RunOutcome = "succeeded" | "failed" | "running" | "stopped";

export type GenerationState = {
  /** When this state was computed, by the database clock. A new value means a fresh render. */
  asOf: string;
  /** `running`: a run is in flight and young enough to be alive. `expired`: one is still marked running but is past the limit. */
  phase: "idle" | "running" | "expired";
  /** Seconds since the running run started. 0 unless a run is running or expired. */
  runningForSeconds: number;
  /** Seconds until a running run is presumed dead. 0 unless running. */
  expiresInSeconds: number;
  /** Seconds until another run may start for this employee (the cooldown), 0 when none. */
  cooldownSeconds: number;
  attemptsToday: number;
  dailyCap: number;
  remainingToday: number;
  capReached: boolean;
  last: null | {
    outcome: RunOutcome;
    /** A fixed sentence about a failed or stopped run. */
    explanation: string | null;
    startedAt: string;
    inputTokens: number | null;
    outputTokens: number | null;
    latencyMs: number | null;
    providerRequests: number | null;
  };
  usage: { inputTokens: number; outputTokens: number; providerRequests: number; failed: number };
};

const MODEL_ANSWER = "The AI's answer did not pass the automatic checks.";
const SERVICE_DOWN = "The AI service was not available.";
const NOT_SET_UP = "AI insights are not set up correctly. Ask your administrator.";

const FAILURE_TEXT: Readonly<Record<string, string>> = {
  model_refusal: MODEL_ANSWER,
  response_incomplete: MODEL_ANSWER,
  content_filtered: MODEL_ANSWER,
  malformed_response: MODEL_ANSWER,
  invalid_json: MODEL_ANSWER,
  invalid_content: MODEL_ANSWER,
  evidence_invalid: MODEL_ANSWER,
  response_failed: SERVICE_DOWN,
  http_408: SERVICE_DOWN,
  http_429: SERVICE_DOWN,
  http_5xx: SERVICE_DOWN,
  request_timeout: SERVICE_DOWN,
  network_error: SERVICE_DOWN,
  deadline_exceeded: "It took too long to finish, so nothing was saved.",
  quota_exceeded: SERVICE_DOWN,
  http_400: SERVICE_DOWN,
  http_404: SERVICE_DOWN,
  http_422: SERVICE_DOWN,
  http_error: SERVICE_DOWN,
  source_changed: "A review changed while it was being generated, so nothing was saved.",
  insufficient_history: "There were fewer than two saved reviews.",
  run_abandoned: `It did not finish within ${Math.round(STALE_RUN_SECONDS / 60)} minutes and was stopped.`,
  internal_error: "Something went wrong while it was running.",
};
const GENERIC_FAILURE = "It did not complete.";
// The provider refused our credentials or our settings (401, 403, or an invalid
// key, model or address). The same sentence for all of them: the manager can do
// nothing but tell an administrator.
const NOT_SET_UP_CODE = /^(?:http_40[13]|invalid_[a-z]+_(?:config|url|key))$/;

/** A fixed sentence for a stored run error code. Never the code itself, never anything else from the database. */
export function failureText(code: string | null): string {
  if (code !== null && NOT_SET_UP_CODE.test(code)) return NOT_SET_UP;
  return (code !== null && Object.hasOwn(FAILURE_TEXT, code) ? FAILURE_TEXT[code] : undefined) ?? GENERIC_FAILURE;
}

const seconds = (from: string, to: string): number | null => {
  const a = Date.parse(from);
  const b = Date.parse(to);
  return Number.isNaN(a) || Number.isNaN(b) ? null : (b - a) / 1000;
};

/** The state for one employee. `null` row (no status could be read) is treated as "nothing known": nothing is blocked here, and the Edge Function and the database enforce every limit regardless. */
export function buildGenerationState(row: GenerationStatusRow | null): GenerationState {
  if (row === null) {
    return {
      asOf: new Date(0).toISOString(),
      phase: "idle",
      runningForSeconds: 0,
      expiresInSeconds: 0,
      cooldownSeconds: 0,
      attemptsToday: 0,
      dailyCap: DAILY_CAP,
      remainingToday: DAILY_CAP,
      capReached: false,
      last: null,
      usage: { inputTokens: 0, outputTokens: 0, providerRequests: 0, failed: 0 },
    };
  }
  const now = row.serverNow;
  let phase: GenerationState["phase"] = "idle";
  let runningForSeconds = 0;
  let expiresInSeconds = 0;
  if (row.runningSince !== null) {
    const age = seconds(row.runningSince, now);
    if (age !== null) {
      runningForSeconds = Math.max(0, Math.floor(age));
      // Same boundary as the database: a run is dead when it is OLDER than the limit.
      if (age > STALE_RUN_SECONDS) phase = "expired";
      else {
        phase = "running";
        expiresInSeconds = Math.max(1, Math.ceil(STALE_RUN_SECONDS - age));
      }
    }
  }
  let cooldownSeconds = 0;
  if (row.lastStartedAt !== null) {
    const since = seconds(row.lastStartedAt, now);
    if (since !== null && since < COOLDOWN_SECONDS) cooldownSeconds = Math.max(1, Math.ceil(COOLDOWN_SECONDS - since));
  }
  let last: GenerationState["last"] = null;
  if (row.lastStartedAt !== null && row.lastStatus !== null) {
    const stopped = row.lastStatus === "failed" && row.lastErrorCode === "run_abandoned";
    // A run still marked "running" that is past the limit has, in effect, stopped.
    const expired = row.lastStatus === "running" && phase === "expired";
    const outcome: RunOutcome = stopped || expired ? "stopped" : row.lastStatus;
    last = {
      outcome,
      explanation:
        outcome === "failed" || outcome === "stopped"
          ? expired
            ? failureText("run_abandoned")
            : failureText(row.lastErrorCode)
          : null,
      startedAt: row.lastStartedAt,
      inputTokens: row.lastInputTokens,
      outputTokens: row.lastOutputTokens,
      latencyMs: row.lastLatencyMs,
      providerRequests: row.lastProviderRequests,
    };
  }
  return {
    asOf: now,
    phase,
    runningForSeconds,
    expiresInSeconds,
    cooldownSeconds,
    attemptsToday: row.attempts24h,
    dailyCap: DAILY_CAP,
    remainingToday: Math.max(0, DAILY_CAP - row.attempts24h),
    capReached: row.attempts24h >= DAILY_CAP,
    last,
    usage: {
      inputTokens: row.inputTokens24h,
      outputTokens: row.outputTokens24h,
      providerRequests: row.providerRequests24h,
      failed: row.failed24h,
    },
  };
}

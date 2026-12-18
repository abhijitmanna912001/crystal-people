// @vitest-environment node
//
// The time numbers of one generation request must fit together. They live in four
// places (the function, the Server Action, the page's maxDuration and the stale-run
// rule), and a change to one that no longer fits the others brings back the bug
// this file guards against: the caller gives up while the work is still running.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { GENERATION_DEADLINE_MS as HANDLER_DEADLINE, PROVIDER_MAX_RETRIES, PROVIDER_TIMEOUT_MS } from "../generate-insight/handler.ts";
import {
  CLEANUP_RESERVE_MS,
  GENERATION_DEADLINE_MS,
  INVOKE_TIMEOUT_MS,
  REST_REQUEST_TIMEOUT_MS,
  STALE_RUN_SECONDS,
} from "./generation-limits.ts";
import { MIN_ATTEMPT_MS } from "./openai-client.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (relative: string) => readFileSync(join(ROOT, relative), "utf8");

/** What the Next.js page asks the platform for, read from the source because Next.js itself reads it statically. */
function pageMaxDurationMs(): number {
  const match = /export const maxDuration = (\d+);/.exec(read("src/app/(manager)/manager/employees/[employeeId]/page.tsx"));
  if (!match) throw new Error("the page must export a literal maxDuration");
  return Number(match[1]) * 1000;
}

/** The latest the function can still be working: the deadline, then its database cleanup. */
const LATEST_REPLY_MS = GENERATION_DEADLINE_MS + CLEANUP_RESERVE_MS;

/** Supabase's documented request idle timeout (and the free plan's wall clock): docs "Edge Functions limits". */
const SUPABASE_DOCUMENTED_IDLE_TIMEOUT_MS = 150_000;

describe("the generation time budget", () => {
  it("has one deadline, shared by the handler", () => {
    expect(HANDLER_DEADLINE).toBe(GENERATION_DEADLINE_MS);
  });

  it("reserves time for two database calls after the deadline", () => {
    expect(CLEANUP_RESERVE_MS).toBe(2 * REST_REQUEST_TIMEOUT_MS);
    expect(LATEST_REPLY_MS).toBe(100_000);
  });

  it("is long enough for one real attempt and a repair, and the attempt limit fits inside it", () => {
    expect(PROVIDER_TIMEOUT_MS).toBeLessThan(GENERATION_DEADLINE_MS);
    expect(MIN_ATTEMPT_MS).toBeLessThanOrEqual(PROVIDER_TIMEOUT_MS);
    // First attempt at its limit, a wait, and a repair that still has a worthwhile slice.
    expect(PROVIDER_TIMEOUT_MS + 1000 + MIN_ATTEMPT_MS).toBeLessThanOrEqual(GENERATION_DEADLINE_MS);
    expect(PROVIDER_MAX_RETRIES).toBeGreaterThanOrEqual(0);
  });

  it("answers before the Server Action stops waiting", () => {
    expect(LATEST_REPLY_MS).toBeLessThan(INVOKE_TIMEOUT_MS);
  });

  it("makes the Server Action stop waiting before the page's maxDuration, so the action (not the platform) ends the wait", () => {
    expect(pageMaxDurationMs()).toBe(120_000);
    expect(INVOKE_TIMEOUT_MS).toBeLessThan(pageMaxDurationMs());
    // Room left on the page for the work before and after the call.
    expect(pageMaxDurationMs() - INVOKE_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
  });

  it("finishes long before a live run could be recovered as dead", () => {
    expect(LATEST_REPLY_MS).toBeLessThan(STALE_RUN_SECONDS * 1000);
  });

  it("stays inside the documented Supabase request idle timeout, which is also the free plan's wall clock", () => {
    expect(LATEST_REPLY_MS).toBeLessThanOrEqual(SUPABASE_DOCUMENTED_IDLE_TIMEOUT_MS);
  });

  it("is used by the Server Action from the one shared constant, not a copy", () => {
    const actions = read("src/features/insights/actions.ts");
    expect(actions).toMatch(/import \{ INVOKE_TIMEOUT_MS \} from "@insight-shared\/generation-limits\.ts";/);
    expect(actions).not.toMatch(/const INVOKE_TIMEOUT_MS\s*=/);
    expect(actions).toMatch(/timeout: INVOKE_TIMEOUT_MS/);
  });

  it("is used by the REST adapter from the one shared constant, not a copy", () => {
    const rest = read("supabase/functions/generate-insight/supabase-rest.ts");
    expect(rest).toMatch(/REST_REQUEST_TIMEOUT_MS/);
    expect(rest).not.toMatch(/const REQUEST_TIMEOUT_MS\s*=/);
  });
});

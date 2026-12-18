// An in-memory world for handler tests: fake ports, a scripted OpenAI, a clock,
// and a record of every call and every log line. No network, no database, no key.
//
// Not imported by index.ts, so it is never bundled or deployed.

import type { InsightContent } from "../../_shared/insight-schema.ts";
import { FAKE_API_KEY, rawSnapshot, validContent } from "../../_shared/testing/fixtures.ts";
import { contentBody, fakeFetch, okStep, type RecordedCall, type Step } from "../../_shared/testing/mock-openai.ts";
import type { ProviderConfig, ProviderProblem } from "../config.ts";
import type { AdminPort, Deps, DraftInput, EmployeeRow, FailedRun, LogEvent, StartRunLimits } from "../handler.ts";

export const T0 = Date.parse("2026-12-18T12:00:00.000Z");
export const TOKEN = "header.payload-USER-TOKEN.signature";
export const SERVICE_KEY = "service-key-not-real";

export const IDS = {
  userId: "11111111-1111-4111-8111-111111111111",
  manager: "22222222-2222-4222-8222-222222222222",
  employee: "33333333-3333-4333-8333-333333333333",
  otherManager: "44444444-4444-4444-8444-444444444444",
  run: "55555555-5555-4555-8555-555555555555",
  insight: "66666666-6666-4666-8666-666666666666",
  oldRun: "77777777-7777-4777-8777-777777777777",
  cached: "88888888-8888-4888-8888-888888888888",
} as const;

export type World = {
  /** What the auth server says about the token. Null means invalid. */
  authenticated: { userId: string } | null | "throws";
  caller: EmployeeRow | null;
  employees: Record<string, EmployeeRow | null>;
  snapshot: unknown;
  reusable: { id: string } | null;
  /** A run is in flight (set by a successful startRun, cleared when it fails). */
  running: boolean;
  /** What start_ai_generation answers when no run is in flight. */
  startRun: "ok" | "in_progress" | "invalid_target" | "daily_cap" | { cooldown: number };
  /** The database also found and failed a dead run while starting this one. */
  recovered: boolean;
  recordRequestsThrows: boolean;
  createDraft: { ok: true } | { ok: false; sqlState: string | null } | "throws";
  failRunThrows: boolean;
  provider: { ok: true; value: ProviderConfig } | { ok: false; problem: ProviderProblem | "supabase_config" };
  openai: Step[];
  /** Make a read throw, to test unexpected failures. */
  throwIn: "getSnapshot" | "getEmployee" | "startRun" | null;
};

export function defaultWorld(): World {
  return {
    authenticated: { userId: IDS.userId },
    caller: { id: IDS.manager, role: "manager" },
    employees: { [IDS.employee]: { id: IDS.employee, role: "employee" }, [IDS.otherManager]: { id: IDS.otherManager, role: "manager" } },
    snapshot: rawSnapshot(),
    reusable: null,
    running: false,
    startRun: "ok",
    recovered: false,
    recordRequestsThrows: false,
    createDraft: { ok: true },
    failRunThrows: false,
    provider: { ok: true, value: { apiKey: FAKE_API_KEY, model: "test-model-not-real", baseUrl: "https://api.openai.com" } },
    openai: [okStep(contentBody(validContent()))],
    throwIn: null,
  };
}

export type Harness = {
  deps: Deps;
  world: World;
  /** Every port call, in order, as "name" or "name:detail". */
  calls: string[];
  failedRuns: Array<{ runId: string; details: FailedRun }>;
  drafts: DraftInput[];
  startedRuns: Array<{ employeeId: string; requestedBy: string; limits: StartRunLimits }>;
  recordedRequests: Array<{ runId: string; count: number }>;
  logs: LogEvent[];
  openaiCalls: RecordedCall[];
  clock: { t: number };
  safetyIds: string[];
};

export function makeHarness(overrides: Partial<World> = {}): Harness {
  const world: World = { ...defaultWorld(), ...overrides };
  const calls: string[] = [];
  const failedRuns: Harness["failedRuns"] = [];
  const drafts: DraftInput[] = [];
  const startedRuns: Harness["startedRuns"] = [];
  const recordedRequests: Harness["recordedRequests"] = [];
  const logs: LogEvent[] = [];
  const safetyIds: string[] = [];
  const clock = { t: T0 };
  const openai = fakeFetch(world.openai);
  let requestCounter = 0;

  const admin: AdminPort = {
    async startRun(employeeId, requestedBy, limits) {
      calls.push("startRun");
      if (world.throwIn === "startRun") throw new Error("SELECT * FROM secret_table WHERE leak");
      startedRuns.push({ employeeId, requestedBy, limits });
      const recovered = world.recovered;
      // A run already in flight is "in progress" for anyone else who asks (as the database says).
      if (world.running) return { ok: false, reason: "in_progress", recovered };
      if (world.startRun === "ok") {
        world.running = true;
        return { ok: true, id: IDS.run, recovered };
      }
      if (typeof world.startRun === "object") return { ok: false, reason: "cooldown", retryAfterSeconds: world.startRun.cooldown, recovered };
      return { ok: false, reason: world.startRun, recovered };
    },
    async recordProviderRequests(runId, count) {
      calls.push("recordProviderRequests");
      if (world.recordRequestsThrows) throw new Error("update failed with secret detail");
      recordedRequests.push({ runId, count });
    },
    async failRun(runId, details) {
      calls.push(`failRun:${details.errorCode}`);
      failedRuns.push({ runId, details });
      if (world.failRunThrows) throw new Error("update failed with secret detail");
      // A failed run is no longer running.
      world.running = false;
    },
    async createDraft(input) {
      calls.push("createDraft");
      drafts.push(input);
      if (world.createDraft === "throws") throw new Error("network down: https://db.internal/secret");
      return world.createDraft.ok ? { ok: true, insightId: IDS.insight } : world.createDraft;
    },
  };

  const deps: Deps = {
    provider: world.provider,
    async authenticate(token) {
      calls.push(`authenticate`);
      void token;
      if (world.authenticated === "throws") throw new Error("auth server unreachable");
      return world.authenticated;
    },
    forUser(token) {
      void token;
      return {
        async getCaller() {
          calls.push("getCaller");
          return world.caller;
        },
        async getEmployee(employeeId) {
          calls.push("getEmployee");
          if (world.throwIn === "getEmployee") throw new Error("boom");
          return world.employees[employeeId] ?? null;
        },
        async getSnapshot() {
          calls.push("getSnapshot");
          if (world.throwIn === "getSnapshot") throw new Error("SELECT feedback FROM performance_reviews -- SECRET-FEEDBACK-MARKER");
          return world.snapshot;
        },
        async findReusableInsight(_employeeId, hash) {
          calls.push(`findReusableInsight:${hash}`);
          return world.reusable;
        },
      };
    },
    admin,
    fetchFn: openai.fetchFn,
    async sleep(ms) {
      clock.t += ms;
    },
    random: () => 0.5,
    now: () => clock.t,
    newRequestId: () => `req-${++requestCounter}`,
    async safetyId(managerId) {
      safetyIds.push(managerId);
      return "m_testhash0123456789abcdef";
    },
    log: (event) => logs.push(event),
  };

  return { deps, world, calls, failedRuns, drafts, startedRuns, recordedRequests, logs, openaiCalls: openai.calls, clock, safetyIds };
}

export type PostOptions = {
  token?: string | null;
  authorization?: string | null;
  contentType?: string | null;
  method?: string;
  rawBody?: string;
  contentLength?: number;
};

/** A request as the platform would deliver it. */
export function post(body: unknown = { employeeId: IDS.employee }, options: PostOptions = {}): Request {
  const headers = new Headers();
  const authorization = options.authorization !== undefined ? options.authorization : options.token === null ? null : `Bearer ${options.token ?? TOKEN}`;
  if (authorization !== null) headers.set("authorization", authorization);
  if (options.contentType !== null) headers.set("content-type", options.contentType ?? "application/json");
  if (options.contentLength !== undefined) headers.set("content-length", String(options.contentLength));
  const method = options.method ?? "POST";
  return new Request("http://localhost/functions/v1/generate-insight", {
    method,
    headers,
    ...(method === "GET" || method === "HEAD" ? {} : { body: options.rawBody ?? JSON.stringify(body) }),
  });
}

export async function read(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function contentFor(edit: (content: InsightContent) => void): InsightContent {
  const content = validContent();
  edit(content);
  return content;
}

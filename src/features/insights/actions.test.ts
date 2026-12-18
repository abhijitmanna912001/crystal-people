// @vitest-environment node
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentEmployee: vi.fn(),
  getEmployee: vi.fn(),
  createClient: vi.fn(),
  invoke: vi.fn(),
  revalidatePath: vi.fn(),
  getSession: vi.fn(),
  getClaims: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth/session", () => ({ getCurrentEmployee: mocks.getCurrentEmployee }));
vi.mock("@/features/employees/queries", () => ({ getEmployee: mocks.getEmployee }));

import { generateInsight } from "./actions";
import { GENERATE_MESSAGES } from "./generation";

const MANAGER = {
  id: "a0000000-0000-4000-8000-000000000001",
  authUserId: "f0000000-0000-4000-8000-000000000001",
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
  role: "manager" as const,
};
const EMPLOYEE_ACTOR = { ...MANAGER, id: "e0000000-0000-4000-8000-000000000002", role: "employee" as const };
const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";
const INSIGHT_ID = "66666666-6666-4666-8666-666666666666";
const EMPLOYEE = {
  id: EMPLOYEE_ID,
  name: "Amara Okafor",
  email: "amara.okafor@example.com",
  department: "Engineering",
  jobTitle: "Engineer",
  startMonth: "2026-01" as const,
};

/** What supabase-js hands back for a function that answered 2xx. */
const success = (status: number, data: unknown) => ({ data, error: null, response: new Response(null, { status }) });

/** What supabase-js hands back for a function that answered with an error status. */
function httpError(status: number, body: unknown, raw = false) {
  const response = new Response(raw ? String(body) : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  return { data: null, error: new FunctionsHttpError(response), response: undefined };
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentEmployee.mockResolvedValue(MANAGER);
  mocks.getEmployee.mockResolvedValue(EMPLOYEE);
  mocks.createClient.mockResolvedValue({
    functions: { invoke: mocks.invoke },
    auth: { getSession: mocks.getSession, getClaims: mocks.getClaims },
  });
  mocks.invoke.mockResolvedValue(success(201, { insightId: INSIGHT_ID, cached: false, requestId: "r" }));
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  consoleError.mockRestore();
});

/** `run()` sends a valid request; `run(x)` sends exactly `x`, including `undefined`. */
const run = (...args: [] | [unknown]) =>
  generateInsight((args.length === 0 ? { employeeId: EMPLOYEE_ID } : args[0]) as { employeeId: string });

function expectNothingCalled() {
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
}

describe("who may generate", () => {
  it("refuses anyone who is not signed in, and calls nothing", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unauthenticated", message: GENERATE_MESSAGES.unauthenticated });
    expectNothingCalled();
    expect(mocks.getEmployee).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("refuses an employee, even for their own id, and calls nothing", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    const result = await run({ employeeId: EMPLOYEE_ACTOR.id });
    expect(result).toMatchObject({ ok: false, error: "forbidden", message: GENERATE_MESSAGES.forbidden });
    expectNothingCalled();
    expect(mocks.getEmployee).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads the role from the database record, ignoring anything the caller sends", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    const result = await run({ employeeId: EMPLOYEE_ID, role: "manager", user_metadata: { role: "manager" }, userId: MANAGER.id });
    expect(result).toMatchObject({ ok: false, error: "forbidden" });
    expectNothingCalled();
  });

  it("answers 'unavailable' when the session can not be read, and calls nothing", async () => {
    mocks.getCurrentEmployee.mockRejectedValue(new Error("database down: SECRET-DETAIL"));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
    expectNothingCalled();
  });

  it("checks the caller before it looks at the input", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);
    // An invalid input from an anonymous caller still reports "not signed in".
    expect(await run("not even an object")).toMatchObject({ error: "unauthenticated" });
  });
});

describe("the input is never trusted", () => {
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", EMPLOYEE_ID],
    ["a number", 7],
    ["an array", [EMPLOYEE_ID]],
    ["an empty object", {}],
    ["a non-UUID id", { employeeId: "emp-001" }],
    ["an id that is a number", { employeeId: 7 }],
    ["an id that is an object", { employeeId: { toString: () => EMPLOYEE_ID } }],
    ["an id with a path in it", { employeeId: `${EMPLOYEE_ID}/../x` }],
    ["an id with a query in it", { employeeId: `${EMPLOYEE_ID}?force=true` }],
    ["an id with whitespace", { employeeId: ` ${EMPLOYEE_ID}` }],
  ])("%s gives invalid_request and calls nothing", async (_name, input) => {
    const result = await run(input);
    expect(result).toMatchObject({ ok: false, error: "invalid_request", message: GENERATE_MESSAGES.invalid_request });
    expectNothingCalled();
    expect(mocks.getEmployee).not.toHaveBeenCalled();
  });

  it("forwards only the employee id: extra fields (a role, a user id, force) are dropped", async () => {
    await run({ employeeId: EMPLOYEE_ID, role: "manager", userId: MANAGER.id, force: true, token: "x", requestedBy: MANAGER.id });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke.mock.calls[0][1].body).toEqual({ employeeId: EMPLOYEE_ID });
  });

  it("lower-cases a valid id", async () => {
    await run({ employeeId: EMPLOYEE_ID.toUpperCase() });
    expect(mocks.getEmployee).toHaveBeenCalledWith(EMPLOYEE_ID);
    expect(mocks.invoke.mock.calls[0][1].body).toEqual({ employeeId: EMPLOYEE_ID });
  });
});

describe("the employee must exist and be visible to this manager", () => {
  it("answers not_found without calling the Edge Function", async () => {
    mocks.getEmployee.mockResolvedValue(null);
    expect(await run()).toMatchObject({ ok: false, error: "not_found", message: GENERATE_MESSAGES.not_found });
    expectNothingCalled();
  });

  it("answers 'unavailable' when the employee can not be read", async () => {
    mocks.getEmployee.mockRejectedValue(new Error("boom"));
    expect(await run()).toMatchObject({ ok: false, error: "unavailable" });
    expectNothingCalled();
  });
});

describe("calling the Edge Function", () => {
  it("invokes generate-insight with only the employee id and a timeout", async () => {
    await run();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    const [name, options] = mocks.invoke.mock.calls[0];
    expect(name).toBe("generate-insight");
    expect(options.body).toEqual({ employeeId: EMPLOYEE_ID });
    expect(options.timeout).toBeGreaterThanOrEqual(100_000);
    // No credential is added by this code: supabase-js attaches the signed-in user's own.
    expect(Object.keys(options).sort()).toEqual(["body", "timeout"]);
    expect(options.headers).toBeUndefined();
  });

  it("uses the per-request server client, as the signed-in user", async () => {
    await run();
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
  });

  it("never reads a session or token itself", async () => {
    await run();
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });
});

describe("a draft was created", () => {
  it("reports success and refreshes the employee page", async () => {
    const result = await run();
    expect(result).toEqual({ ok: true, kind: "created", message: GENERATE_MESSAGES.created });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/manager/employees/${EMPLOYEE_ID}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/manager/employees/[employeeId]", "page");
  });

  it("says plainly that the draft is not approved and the employee can not see it", () => {
    expect(GENERATE_MESSAGES.created).toMatch(/not approved/);
    expect(GENERATE_MESSAGES.created).toMatch(/employee can not see it/);
  });

  it("does not return the insight id or any content: the page reads it through the normal query", async () => {
    const result = await run();
    expect(JSON.stringify(result)).not.toContain(INSIGHT_ID);
  });
});

describe("an existing result was found (cached)", () => {
  it("reports it as cached, not as a new draft, and still refreshes the page", async () => {
    mocks.invoke.mockResolvedValue(success(200, { insightId: INSIGHT_ID, cached: true, requestId: "r" }));
    const result = await run();
    expect(result).toEqual({ ok: true, kind: "cached", message: GENERATE_MESSAGES.cached });
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });
});

describe("the Edge Function refuses (its rules are preserved, not re-implemented)", () => {
  const cases: Array<[string, number, Record<string, unknown>, string]> = [
    ["not signed in", 401, { error: "unauthenticated" }, "unauthenticated"],
    ["not a manager", 403, { error: "forbidden" }, "forbidden"],
    ["an unknown employee", 404, { error: "not_found" }, "not_found"],
    ["fewer than two reviews", 422, { error: "insufficient_history" }, "insufficient_history"],
    ["a run already in progress", 409, { error: "generation_in_progress" }, "generation_in_progress"],
    ["reviews that changed while generating", 409, { error: "source_changed" }, "source_changed"],
    ["a bad request", 400, { error: "invalid_request" }, "invalid_request"],
    ["unusable model output", 502, { error: "invalid_model_output" }, "invalid_model_output"],
    ["an unavailable AI service", 503, { error: "upstream_unavailable" }, "upstream_unavailable"],
    ["a configuration problem", 500, { error: "not_configured" }, "not_configured"],
    ["an internal error", 500, { error: "internal_error" }, "internal_error"],
  ];

  it.each(cases)("%s gives %s with fixed text, and refreshes nothing", async (_name, status, body, error) => {
    mocks.invoke.mockResolvedValue(httpError(status, { ...body, requestId: "r" }));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error, message: GENERATE_MESSAGES[error as keyof typeof GENERATE_MESSAGES] });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("explains a cooldown, including how long to wait", async () => {
    mocks.invoke.mockResolvedValue(httpError(429, { error: "rate_limited", reason: "cooldown", retryAfterSeconds: 42 }));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "rate_limited", retryAfterSeconds: 42 });
    expect(!result.ok && result.message).toMatch(/a moment ago/);
    expect(!result.ok && result.message).toMatch(/42 seconds/);
  });

  it("uses the singular for one second", async () => {
    mocks.invoke.mockResolvedValue(httpError(429, { error: "rate_limited", reason: "cooldown", retryAfterSeconds: 1 }));
    const result = await run();
    expect(!result.ok && result.message).toMatch(/in 1 second\./);
  });

  it("explains the daily cap", async () => {
    mocks.invoke.mockResolvedValue(httpError(429, { error: "rate_limited", reason: "daily_cap" }));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "rate_limited", message: GENERATE_MESSAGES.rate_limited_daily_cap });
    expect(!result.ok && result.message).toMatch(/today's limit/);
  });

  it("copes with a rate limit that gives no reason", async () => {
    mocks.invoke.mockResolvedValue(httpError(429, { error: "rate_limited" }));
    expect(await run()).toMatchObject({ ok: false, error: "rate_limited", message: GENERATE_MESSAGES.rate_limited });
  });

  it("treats the platform's own 401 (a different body shape) as 'not signed in'", async () => {
    mocks.invoke.mockResolvedValue(httpError(401, { code: "UNAUTHORIZED_INVALID_JWT_FORMAT", message: "Invalid JWT format" }));
    expect(await run()).toMatchObject({ ok: false, error: "unauthenticated" });
  });

  it("does not describe a configuration problem to the user beyond 'ask your administrator'", () => {
    expect(GENERATE_MESSAGES.not_configured).not.toMatch(/key|secret|openai|model|env/i);
  });
});

describe("a reply that is not the contract is never shown", () => {
  it.each([
    ["an HTML error page", () => httpError(502, "<html>Bad gateway SECRET-DETAIL</html>", true)],
    ["an empty error body", () => httpError(500, "", true)],
    ["an unknown error code", () => httpError(500, { error: "database_exploded", message: "SECRET-DETAIL" })],
    ["a success with no insight id", () => success(201, { cached: false })],
    ["a success that contradicts its status", () => success(201, { insightId: INSIGHT_ID, cached: true })],
    ["a success with an invalid id", () => success(201, { insightId: "../etc/passwd", cached: false })],
    ["a success that is text", () => success(200, "OK")],
    ["no response object at all", () => ({ data: { insightId: INSIGHT_ID, cached: false }, error: null, response: undefined })],
  ])("%s gives 'unavailable' with fixed text", async (_name, reply) => {
    mocks.invoke.mockResolvedValue(reply());
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable", message: GENERATE_MESSAGES.unavailable });
    expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["a network failure", () => ({ data: null, error: new FunctionsFetchError(new TypeError("fetch failed: https://x/?token=SECRET-DETAIL")), response: undefined })],
    ["a relay error", () => ({ data: null, error: new FunctionsRelayError(new Response("relay SECRET-DETAIL", { status: 500 })), response: undefined })],
  ])("%s gives 'unavailable'", async (_name, reply) => {
    mocks.invoke.mockResolvedValue(reply());
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
  });

  it.each([
    ["an aborted request (timeout)", new DOMException("The operation was aborted. SECRET-DETAIL", "AbortError"), "timed out or was aborted"],
    ["a timeout error", new DOMException("SECRET-DETAIL", "TimeoutError"), "timed out or was aborted"],
    ["a network failure", new TypeError("fetch failed: https://x/?token=SECRET-DETAIL"), "network failure"],
    ["an unrecognised send failure", new Error("SECRET-DETAIL"), "could not be sent"],
  ])("logs %s by kind, keeps the same user message, and leaks nothing", async (_name, cause, expected) => {
    mocks.invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError(cause), response: undefined });
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable", message: GENERATE_MESSAGES.unavailable });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain(expected);
    expect(logged).not.toContain("unexpected reply");
    expect(logged).not.toContain("SECRET-DETAIL");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
  it("still logs a relay error and a malformed reply as an unexpected reply", async () => {
    mocks.invoke.mockResolvedValueOnce({ data: null, error: new FunctionsRelayError(new Response("x", { status: 500 })), response: undefined });
    mocks.invoke.mockResolvedValueOnce(httpError(502, "<html>x</html>", true));
    await run();
    await run();
    expect(consoleError.mock.calls.map((call: unknown[]) => call[0])).toEqual(["Insight not generated (unexpected reply).", "Insight not generated (unexpected reply)."]);
  });
  it("gives 'unavailable' when invoking itself throws, and leaks nothing", async () => {
    mocks.invoke.mockRejectedValue(new Error("connect ECONNREFUSED https://project.supabase.co Bearer SECRET-DETAIL"));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
  });

  it("gives 'unavailable' when the client can not even be created", async () => {
    mocks.createClient.mockRejectedValue(new Error("NEXT_PUBLIC_SUPABASE_URL is not set"));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("NEXT_PUBLIC");
  });
});

describe("safe logging", () => {
  it("logs a failure as a code only: no body, no message, no ids, no token", async () => {
    mocks.invoke.mockResolvedValue(httpError(500, { error: "internal_error", message: "SECRET-DETAIL", detail: "Bearer abc.def.ghi" }));
    await run();
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("internal_error");
    for (const secret of ["SECRET-DETAIL", "Bearer", "abc.def.ghi", EMPLOYEE_ID, MANAGER.id, MANAGER.email, EMPLOYEE.name, INSIGHT_ID]) {
      expect(logged).not.toContain(secret);
    }
  });

  it("logs nothing at all on success", async () => {
    await run();
    mocks.invoke.mockResolvedValue(success(200, { insightId: INSIGHT_ID, cached: true }));
    await run();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("never logs when the caller is simply refused", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    await run();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("logs a thrown error as a fixed sentence, never the error's own text", async () => {
    mocks.invoke.mockRejectedValue(new Error("SECRET-DETAIL"));
    await run();
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("SECRET-DETAIL");
  });
});

describe("repeated submissions", () => {
  it("two quick calls each ask the Edge Function once, and the function owns the duplicate rule (409)", async () => {
    mocks.invoke
      .mockResolvedValueOnce(success(201, { insightId: INSIGHT_ID, cached: false }))
      .mockResolvedValueOnce(httpError(409, { error: "generation_in_progress" }));
    const [first, second] = await Promise.all([run(), run()]);
    expect(first).toMatchObject({ ok: true, kind: "created" });
    expect(second).toMatchObject({ ok: false, error: "generation_in_progress" });
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it("a repeat after success finds the cached result", async () => {
    mocks.invoke
      .mockResolvedValueOnce(success(201, { insightId: INSIGHT_ID, cached: false }))
      .mockResolvedValueOnce(success(200, { insightId: INSIGHT_ID, cached: true }));
    expect(await run()).toMatchObject({ ok: true, kind: "created" });
    expect(await run()).toMatchObject({ ok: true, kind: "cached" });
  });
});

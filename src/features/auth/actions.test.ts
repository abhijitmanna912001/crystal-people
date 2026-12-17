// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  signOutApi: vi.fn(),
  resolveCurrentEmployee: vi.fn(),
  createClient: vi.fn(),
  cookieGetAll: vi.fn(),
  cookieSet: vi.fn(),
}));

const client = {
  auth: { signInWithPassword: mocks.signInWithPassword, signOut: mocks.signOutApi },
};

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: mocks.cookieGetAll, set: mocks.cookieSet }),
}));
vi.mock("next/navigation", () => ({
  // Next.js's redirect() never returns: it throws. The tests do the same.
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  resolveCurrentEmployee: mocks.resolveCurrentEmployee,
}));

import {
  DEMO_UNAVAILABLE_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_INPUT_MESSAGE,
  NO_ACCESS_MESSAGE,
  SERVICE_UNAVAILABLE_MESSAGE,
  TOO_MANY_ATTEMPTS_MESSAGE,
} from "./auth-messages";
import { signIn, signInAsDemo, signInAsDemoFromForm, signOut } from "./actions";

const PASSWORD = "a-typed-password-that-must-never-be-logged";
const DEMO_PASSWORD = "demo-password-that-must-never-leave-the-server";
const employee = (role: "manager" | "employee") => ({
  id: "e0000000-0000-4000-8000-000000000001",
  authUserId: "f0000000-0000-4000-8000-000000000001",
  name: "Someone",
  email: "someone@example.com",
  jobTitle: "Role",
  role,
});

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.createClient.mockResolvedValue(client);
  mocks.signInWithPassword.mockResolvedValue({ data: {}, error: null });
  mocks.signOutApi.mockResolvedValue({ error: null });
  mocks.resolveCurrentEmployee.mockResolvedValue(employee("employee"));
  mocks.cookieGetAll.mockReturnValue([]);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
  vi.stubEnv("DEMO_PASSWORD", DEMO_PASSWORD);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const authError = (status: number, code = "some_code") => ({ error: { status, code, message: "detail" } });

describe("signIn", () => {
  it.each([
    ["manager", "/manager"],
    ["employee", "/employee"],
  ] as const)("redirects a %s to %s, decided by the employees record", async (role, path) => {
    mocks.resolveCurrentEmployee.mockResolvedValue(employee(role));
    await expect(signIn({ email: "a@example.com", password: PASSWORD })).rejects.toThrow(`NEXT_REDIRECT:${path}`);
  });

  it("signs in with the trimmed email and the password exactly as typed", async () => {
    await expect(signIn({ email: "  a@example.com ", password: ` ${PASSWORD} ` })).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: "a@example.com", password: ` ${PASSWORD} ` });
  });

  it("looks the role up with its OWN client, uncached, after signing in", async () => {
    await expect(signIn({ email: "a@example.com", password: PASSWORD })).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.resolveCurrentEmployee).toHaveBeenCalledWith(client);
    const [signInOrder] = mocks.signInWithPassword.mock.invocationCallOrder;
    const [resolveOrder] = mocks.resolveCurrentEmployee.mock.invocationCallOrder;
    expect(signInOrder).toBeLessThan(resolveOrder);
  });

  it("ignores a role sent by the browser: only the database decides", async () => {
    mocks.resolveCurrentEmployee.mockResolvedValue(employee("employee"));
    const forged = { email: "a@example.com", password: PASSWORD, role: "manager", isManager: true };
    await expect(signIn(forged as never)).rejects.toThrow("NEXT_REDIRECT:/employee");
  });

  describe("input checks (the browser is never trusted)", () => {
    it.each([
      ["an empty email", { email: "", password: PASSWORD }],
      ["a malformed email", { email: "not-an-email", password: PASSWORD }],
      ["an empty password", { email: "a@example.com", password: "" }],
      ["an email over 254 characters", { email: `${"a".repeat(250)}@b.co`, password: PASSWORD }],
      ["a password over 1024 characters", { email: "a@example.com", password: "x".repeat(1025) }],
      ["a missing argument", undefined],
      ["null", null],
      ["non-string fields", { email: 5, password: { toString: (): string => "x" } }],
      ["array fields", { email: ["a@example.com"], password: [PASSWORD] }],
    ])("rejects %s without contacting Supabase", async (_name, input) => {
      await expect(signIn(input as never)).resolves.toEqual({ ok: false, message: INVALID_INPUT_MESSAGE });
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    });
  });

  describe("failures", () => {
    it.each([400, 401, 403, 422])(
      "gives ONE generic message for a refused login (status %i), so accounts can not be probed",
      async (status) => {
        mocks.signInWithPassword.mockResolvedValue(authError(status));
        await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
          ok: false,
          message: INVALID_CREDENTIALS_MESSAGE,
        });
        expect(mocks.resolveCurrentEmployee).not.toHaveBeenCalled();
      },
    );

    it("gives the same message for a wrong password and an unknown email", async () => {
      mocks.signInWithPassword.mockResolvedValue(authError(400, "invalid_credentials"));
      const wrongPassword = await signIn({ email: "marcus.hale@example.com", password: "wrong-password" });
      mocks.signInWithPassword.mockResolvedValue(authError(400, "invalid_credentials"));
      const unknownEmail = await signIn({ email: "nobody@example.com", password: "wrong-password" });
      expect(wrongPassword).toEqual(unknownEmail);
    });

    it("does not reveal an unconfirmed email either", async () => {
      mocks.signInWithPassword.mockResolvedValue(authError(400, "email_not_confirmed"));
      await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toMatchObject({
        message: INVALID_CREDENTIALS_MESSAGE,
      });
    });

    it("tells the user to wait when Supabase rate-limits", async () => {
      mocks.signInWithPassword.mockResolvedValue(authError(429, "over_request_rate_limit"));
      await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
        ok: false,
        message: TOO_MANY_ATTEMPTS_MESSAGE,
      });
    });

    it.each([500, 502, 503, 0])("reports a service problem for status %i", async (status) => {
      mocks.signInWithPassword.mockResolvedValue(authError(status));
      await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
        ok: false,
        message: SERVICE_UNAVAILABLE_MESSAGE,
      });
    });

    it("reports a service problem when Supabase is not configured, and never signs in", async () => {
      mocks.createClient.mockRejectedValue(new Error("NEXT_PUBLIC_SUPABASE_URL is not set."));
      await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
        ok: false,
        message: SERVICE_UNAVAILABLE_MESSAGE,
      });
      expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    });
  });

  describe("a valid login without an employee record", () => {
    beforeEach(() => {
      mocks.resolveCurrentEmployee.mockResolvedValue(null);
      mocks.cookieGetAll.mockReturnValue([
        { name: "sb-127-auth-token", value: "x" },
        { name: "theme", value: "dark" },
      ]);
    });

    it("returns the no-access message and does NOT redirect", async () => {
      await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
        ok: false,
        message: NO_ACCESS_MESSAGE,
      });
    });

    it("ends the session it just created, so nobody stays signed in as an unknown user", async () => {
      await signIn({ email: "a@example.com", password: PASSWORD });
      expect(mocks.signOutApi).toHaveBeenCalledWith({ scope: "local" });
      expect(mocks.cookieSet).toHaveBeenCalledWith(
        "sb-127-auth-token",
        "",
        expect.objectContaining({ maxAge: 0, httpOnly: true }),
      );
    });
  });

  it("ends the session and reports a service problem when the employee lookup fails", async () => {
    mocks.resolveCurrentEmployee.mockRejectedValue(new Error("Could not load the employee record."));
    await expect(signIn({ email: "a@example.com", password: PASSWORD })).resolves.toEqual({
      ok: false,
      message: SERVICE_UNAVAILABLE_MESSAGE,
    });
    expect(mocks.signOutApi).toHaveBeenCalledWith({ scope: "local" });
  });

  it("never logs the email or the password", async () => {
    mocks.signInWithPassword.mockResolvedValue(authError(400, "invalid_credentials"));
    await signIn({ email: "private.person@example.com", password: PASSWORD });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain("private.person");
  });
});

describe("signInAsDemo", () => {
  it("is off unless DEMO_LOGIN_ENABLED is exactly 'true'", async () => {
    for (const value of [undefined, "", "false", "TRUE", "True", "1", "yes", " true", "true "]) {
      vi.stubEnv("DEMO_LOGIN_ENABLED", value as string);
      if (value === undefined) delete process.env.DEMO_LOGIN_ENABLED;
      await expect(signInAsDemo("manager")).resolves.toEqual({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it.each([
    ["manager", "marcus.hale@example.com", "/manager"],
    ["employee", "amara.okafor@example.com", "/employee"],
  ] as const)("signs in the %s demo account and redirects to %s", async (role, email, path) => {
    mocks.resolveCurrentEmployee.mockResolvedValue(employee(role));
    await expect(signInAsDemo(role)).rejects.toThrow(`NEXT_REDIRECT:${path}`);
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email, password: DEMO_PASSWORD });
  });

  it.each(["admin", "", "MANAGER", "manager ", "__proto__", "constructor", "../manager", "employee,manager"])(
    "refuses the role %j without contacting Supabase",
    async (role) => {
      await expect(signInAsDemo(role)).resolves.toEqual({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
      expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    },
  );

  it("refuses a non-string role", async () => {
    await expect(signInAsDemo({ role: "manager" } as never)).resolves.toMatchObject({ ok: false });
    await expect(signInAsDemo(undefined as never)).resolves.toMatchObject({ ok: false });
  });

  it("does nothing when the demo password is not configured, and says so without a value", async () => {
    vi.stubEnv("DEMO_PASSWORD", "");
    await expect(signInAsDemo("manager")).resolves.toEqual({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("DEMO_PASSWORD is not set"));
  });

  it("requires the account to REALLY have the requested role, else ends the session", async () => {
    // The 'manager' demo account somehow resolves to an employee record.
    mocks.resolveCurrentEmployee.mockResolvedValue(employee("employee"));
    await expect(signInAsDemo("manager")).resolves.toEqual({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
    expect(mocks.signOutApi).toHaveBeenCalledWith({ scope: "local" });
  });

  it("reports an unavailable demo (not 'incorrect password') when the demo account is rejected", async () => {
    mocks.signInWithPassword.mockResolvedValue(authError(400, "invalid_credentials"));
    await expect(signInAsDemo("manager")).resolves.toEqual({ ok: false, message: DEMO_UNAVAILABLE_MESSAGE });
  });

  it("passes on a no-access result unchanged", async () => {
    mocks.resolveCurrentEmployee.mockResolvedValue(null);
    await expect(signInAsDemo("manager")).resolves.toEqual({ ok: false, message: NO_ACCESS_MESSAGE });
  });

  it("never returns or logs the demo password", async () => {
    mocks.signInWithPassword.mockResolvedValue(authError(400, "invalid_credentials"));
    const result = await signInAsDemo("manager");
    expect(JSON.stringify(result)).not.toContain(DEMO_PASSWORD);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(DEMO_PASSWORD);
  });
});

describe("signInAsDemoFromForm", () => {
  const form = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(entries)) data.set(key, value);
    return data;
  };

  it("signs in the account named by the pressed button", async () => {
    mocks.resolveCurrentEmployee.mockResolvedValue(employee("manager"));
    await expect(signInAsDemoFromForm(null, form({ role: "manager" }))).rejects.toThrow("NEXT_REDIRECT:/manager");
  });

  it("refuses a missing role, a file upload and unrelated fields", async () => {
    await expect(signInAsDemoFromForm(null, form({}))).resolves.toMatchObject({ ok: false });
    const upload = new FormData();
    upload.set("role", new Blob(["manager"]), "manager.txt");
    await expect(signInAsDemoFromForm(null, upload)).resolves.toMatchObject({ ok: false });
    await expect(signInAsDemoFromForm(null, form({ email: "marcus.hale@example.com" }))).resolves.toMatchObject({
      ok: false,
    });
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it("ignores any email or password in the form: only the fixed accounts are used", async () => {
    mocks.resolveCurrentEmployee.mockResolvedValue(employee("employee"));
    await expect(
      signInAsDemoFromForm(null, form({ role: "employee", email: "victim@example.com", password: "guess" })),
    ).rejects.toThrow("NEXT_REDIRECT:/employee");
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: "amara.okafor@example.com",
      password: DEMO_PASSWORD,
    });
  });
});

describe("signOut", () => {
  it("ends this browser's session only (local scope) and goes to /login", async () => {
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.signOutApi).toHaveBeenCalledWith({ scope: "local" });
  });

  it("removes every Supabase session cookie, including chunks, and nothing else", async () => {
    mocks.cookieGetAll.mockReturnValue([
      { name: "sb-127-auth-token", value: "a" },
      { name: "sb-127-auth-token.0", value: "b" },
      { name: "sb-127-auth-token.1", value: "c" },
      { name: "sb-127-auth-token-code-verifier", value: "d" },
      { name: "theme", value: "dark" },
      { name: "sb-note", value: "keep" },
    ]);
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT");
    const cleared = mocks.cookieSet.mock.calls.map(([name]) => name).sort();
    expect(cleared).toEqual([
      "sb-127-auth-token",
      "sb-127-auth-token-code-verifier",
      "sb-127-auth-token.0",
      "sb-127-auth-token.1",
    ]);
    for (const [, value, options] of mocks.cookieSet.mock.calls) {
      expect(value).toBe("");
      expect(options).toMatchObject({ maxAge: 0, httpOnly: true, sameSite: "lax", path: "/" });
    }
  });

  it("still clears the cookies and redirects when the Auth server can not be reached", async () => {
    mocks.signOutApi.mockRejectedValue(new Error("network down"));
    mocks.cookieGetAll.mockReturnValue([{ name: "sb-127-auth-token", value: "a" }]);
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.cookieSet).toHaveBeenCalledWith("sb-127-auth-token", "", expect.anything());
  });

  it("still clears the cookies and redirects when Supabase is not configured", async () => {
    mocks.createClient.mockRejectedValue(new Error("not configured"));
    mocks.cookieGetAll.mockReturnValue([{ name: "sb-127-auth-token", value: "a" }]);
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.cookieSet).toHaveBeenCalledWith("sb-127-auth-token", "", expect.anything());
  });

  it("works for someone who is not signed in", async () => {
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  maybeSingle: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  from: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/navigation", () => ({
  // Next.js's redirect() never returns: it throws. The tests do the same.
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

import {
  getCurrentEmployee,
  getCurrentUser,
  homePathForRole,
  requireEmployee,
  requireRole,
  resolveCurrentEmployee,
} from "./session";

const AUTH_ID = "f0000000-0000-4000-8000-000000000002";
const EMPLOYEE_ROW = {
  id: "e0000000-0000-4000-8000-000000000001",
  name: "Amara Okafor",
  email: "amara.okafor@example.com",
  job_title: "Senior Engineer",
  role: "employee",
};

function claimsFor(extra: Record<string, unknown> = {}) {
  return { data: { claims: { sub: AUTH_ID, email: "amara.okafor@example.com", ...extra } }, error: null };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getClaims.mockResolvedValue(claimsFor());
  mocks.maybeSingle.mockResolvedValue({ data: EMPLOYEE_ROW, error: null });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.createClient.mockResolvedValue({
    auth: { getClaims: mocks.getClaims, getSession: mocks.getSession, getUser: mocks.getUser },
    from: mocks.from,
  });
});

describe("getCurrentUser", () => {
  it("returns the verified user id and email", async () => {
    await expect(getCurrentUser()).resolves.toEqual({
      authUserId: AUTH_ID,
      email: "amara.okafor@example.com",
    });
  });

  it("returns null for an anonymous visitor", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: { message: "Auth session missing!" } });
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("returns null when getClaims() reports an error, even alongside claims", async () => {
    mocks.getClaims.mockResolvedValue({ ...claimsFor(), error: { message: "bad signature" } });
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("returns null when getClaims() throws", async () => {
    mocks.getClaims.mockRejectedValue(new Error("auth server unreachable"));
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it.each([
    ["no subject", { sub: undefined }],
    ["an empty subject", { sub: "" }],
    ["a non-string subject", { sub: 7 }],
  ])("returns null for claims with %s", async (_name, override) => {
    mocks.getClaims.mockResolvedValue(claimsFor(override));
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("returns a null email when the claim is missing or not text", async () => {
    mocks.getClaims.mockResolvedValue(claimsFor({ email: undefined }));
    await expect(getCurrentUser()).resolves.toEqual({ authUserId: AUTH_ID, email: null });
    mocks.getClaims.mockResolvedValue(claimsFor({ email: 5 }));
    await expect(getCurrentUser()).resolves.toEqual({ authUserId: AUTH_ID, email: null });
  });

  it("verifies with getClaims() and never touches getSession() or getUser()", async () => {
    await getCurrentUser();
    expect(mocks.getClaims).toHaveBeenCalledTimes(1);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});

describe("getCurrentEmployee", () => {
  it("returns the employee record with the database role", async () => {
    await expect(getCurrentEmployee()).resolves.toEqual({
      id: EMPLOYEE_ROW.id,
      authUserId: AUTH_ID,
      name: "Amara Okafor",
      email: "amara.okafor@example.com",
      jobTitle: "Senior Engineer",
      role: "employee",
    });
  });

  it("resolves the manager role from the employees table", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { ...EMPLOYEE_ROW, role: "manager" }, error: null });
    await expect(getCurrentEmployee()).resolves.toMatchObject({ role: "manager" });
  });

  it("looks the record up by the VERIFIED user id, with explicit columns, on the employees table", async () => {
    await getCurrentEmployee();
    expect(mocks.from).toHaveBeenCalledWith("employees");
    expect(mocks.select).toHaveBeenCalledWith("id, name, email, job_title, role");
    expect(mocks.eq).toHaveBeenCalledWith("auth_user_id", AUTH_ID);
  });

  it("queries through the request's own (user-scoped) client", async () => {
    await getCurrentEmployee();
    expect(mocks.createClient).toHaveBeenCalled();
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it("returns null, without querying, when nobody is signed in", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    await expect(getCurrentEmployee()).resolves.toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("returns null for a signed-in user who has no employee record", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getCurrentEmployee()).resolves.toBeNull();
  });

  it.each([
    ["app_metadata", { app_metadata: { role: "manager" } }],
    ["user_metadata", { user_metadata: { role: "manager" } }],
    ["a top-level role claim", { role: "manager" }],
    ["custom claims", { user_role: "manager", app_role: "manager" }],
  ])("ignores a manager role in %s: only the database decides", async (_name, claims) => {
    mocks.getClaims.mockResolvedValue(claimsFor(claims));
    await expect(getCurrentEmployee()).resolves.toMatchObject({ role: "employee" });
  });

  it("throws, instead of returning null, when the database can not be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: "57014", message: "secret detail" } });
    await expect(getCurrentEmployee()).rejects.toThrow("Could not load the employee record.");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("57014"));
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining("secret detail"));
  });

  it("throws for a role value it does not know", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.maybeSingle.mockResolvedValue({ data: { ...EMPLOYEE_ROW, role: "admin" }, error: null });
    await expect(getCurrentEmployee()).rejects.toThrow("unknown role");
  });
});

describe("resolveCurrentEmployee (uncached, for actions that sign in or out)", () => {
  it("asks again on every call instead of remembering an earlier answer", async () => {
    const supabase = await mocks.createClient();
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(resolveCurrentEmployee(supabase)).resolves.toBeNull();

    // Same client, same request: the user has signed in since, so the answer changes.
    mocks.maybeSingle.mockResolvedValueOnce({ data: { ...EMPLOYEE_ROW, role: "manager" }, error: null });
    await expect(resolveCurrentEmployee(supabase)).resolves.toMatchObject({ role: "manager" });

    expect(mocks.getClaims).toHaveBeenCalledTimes(2);
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
  });

  it("verifies the session with getClaims() and reads the role only from the database", async () => {
    const supabase = await mocks.createClient();
    mocks.getClaims.mockResolvedValue(claimsFor({ role: "manager", app_metadata: { role: "manager" } }));
    await expect(resolveCurrentEmployee(supabase)).resolves.toMatchObject({ role: "employee" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("returns null for nobody signed in, without querying", async () => {
    const supabase = await mocks.createClient();
    mocks.getClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    await expect(resolveCurrentEmployee(supabase)).resolves.toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe("requireEmployee", () => {
  it("returns the employee", async () => {
    await expect(requireEmployee()).resolves.toMatchObject({ role: "employee" });
  });

  it("sends an anonymous visitor to /login", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    await expect(requireEmployee()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("sends a signed-in user with no employee record to /login", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(requireEmployee()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});

describe("requireRole", () => {
  it("returns the employee when the database role matches", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { ...EMPLOYEE_ROW, role: "manager" }, error: null });
    await expect(requireRole("manager")).resolves.toMatchObject({ role: "manager" });
  });

  it("sends an employee who asks for the manager area to /employee", async () => {
    await expect(requireRole("manager")).rejects.toThrow("NEXT_REDIRECT:/employee");
  });

  it("sends a manager who asks for the employee area to /manager", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { ...EMPLOYEE_ROW, role: "manager" }, error: null });
    await expect(requireRole("employee")).rejects.toThrow("NEXT_REDIRECT:/manager");
  });

  it("does not let a manager role in the token or metadata open the manager area", async () => {
    mocks.getClaims.mockResolvedValue(
      claimsFor({ role: "manager", app_metadata: { role: "manager" }, user_metadata: { role: "manager" } }),
    );
    await expect(requireRole("manager")).rejects.toThrow("NEXT_REDIRECT:/employee");
  });

  it("sends an anonymous visitor to /login", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: { message: "no session" } });
    await expect(requireRole("manager")).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});

describe("homePathForRole", () => {
  it("maps each role to its area", () => {
    expect(homePathForRole("manager")).toBe("/manager");
    expect(homePathForRole("employee")).toBe("/employee");
  });
});

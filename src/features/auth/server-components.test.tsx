// @vitest-environment node
//
// The async Server Components of the auth feature. They are plain async
// functions, so they are called directly and the element they return is
// inspected. (Rendering async components is not possible in a unit test; the
// real wiring is covered by the live check and by Playwright later.)
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  getCurrentUser: vi.fn(),
  getCurrentEmployee: vi.fn(),
  connection: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));
vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("./actions", () => ({ signOut: vi.fn(), signIn: vi.fn(), signInAsDemoFromForm: vi.fn() }));
vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  requireRole: mocks.requireRole,
  getCurrentUser: mocks.getCurrentUser,
  getCurrentEmployee: mocks.getCurrentEmployee,
}));

import { UserMenu } from "@/components/layout/user-menu";

import { CurrentUserMenu } from "./current-user-menu";
import { DemoAccessButtons } from "./demo-access-buttons";
import { DemoAccessSection } from "./demo-access-section";
import { RoleGuard } from "./role-guard";
import { NoAccessNotice, SignedInGate } from "./signed-in-gate";

const employee = (role: "manager" | "employee") => ({
  id: "e0000000-0000-4000-8000-000000000001",
  authUserId: "f0000000-0000-4000-8000-000000000001",
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
  role,
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.connection.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("RoleGuard", () => {
  it("renders its children once the role check passes", async () => {
    mocks.requireRole.mockResolvedValue(employee("manager"));
    const result = (await RoleGuard({ role: "manager", children: "page content" })) as ReactElement<{
      children: string;
    }>;
    expect(mocks.requireRole).toHaveBeenCalledWith("manager");
    expect(result.props.children).toBe("page content");
  });

  it.each(["manager", "employee"] as const)("asks for the %s role it was given, nothing else", async (role) => {
    mocks.requireRole.mockResolvedValue(employee(role));
    await RoleGuard({ role, children: null });
    expect(mocks.requireRole).toHaveBeenCalledTimes(1);
    expect(mocks.requireRole).toHaveBeenCalledWith(role);
  });

  it("never produces the children when the check redirects (wrong role, anonymous, no record)", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));
    await expect(RoleGuard({ role: "manager", children: "SECRET PAGE" })).rejects.toThrow("NEXT_REDIRECT:/employee");
  });
});

describe("SignedInGate (the login page for someone already signed in)", () => {
  it("renders nothing for an anonymous visitor, so the form shows", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(SignedInGate()).resolves.toBeNull();
    expect(mocks.getCurrentEmployee).not.toHaveBeenCalled();
  });

  it.each([
    ["manager", "/manager"],
    ["employee", "/employee"],
  ] as const)("sends a signed-in %s to %s", async (role, path) => {
    mocks.getCurrentUser.mockResolvedValue({ authUserId: "u", email: "a@example.com" });
    mocks.getCurrentEmployee.mockResolvedValue(employee(role));
    await expect(SignedInGate()).rejects.toThrow(`NEXT_REDIRECT:${path}`);
  });

  it("does NOT redirect a signed-in user without an employee record (no redirect loop)", async () => {
    mocks.getCurrentUser.mockResolvedValue({ authUserId: "u", email: "orphan@example.com" });
    mocks.getCurrentEmployee.mockResolvedValue(null);

    const result = (await SignedInGate()) as ReactElement<{ email: string | null }>;

    expect(result.type).toBe(NoAccessNotice);
    expect(result.props.email).toBe("orphan@example.com");
  });

  it("still opens the login page when the database can not be read", async () => {
    mocks.getCurrentUser.mockResolvedValue({ authUserId: "u", email: "a@example.com" });
    mocks.getCurrentEmployee.mockRejectedValue(new Error("Could not load the employee record."));
    await expect(SignedInGate()).resolves.toBeNull();
  });
});

describe("CurrentUserMenu", () => {
  it("passes the menu only what it displays, never the login id or any token", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(employee("manager"));
    const element = (await CurrentUserMenu()) as ReactElement<Record<string, unknown>>;

    expect(element.type).toBe(UserMenu);
    expect(element.props.identity).toEqual({
      name: "Marcus Hale",
      email: "marcus.hale@example.com",
      jobTitle: "Head of Operations",
    });
    expect(element.props.currentRole).toBe("manager");
    expect(JSON.stringify(element.props)).not.toMatch(/f0000000|authUserId|e0000000/);
  });

  it("renders nothing when there is no employee record", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);
    await expect(CurrentUserMenu()).resolves.toBeNull();
  });

  it("offers the demo switch only when the server has demo login enabled", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(employee("employee"));

    vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
    expect(((await CurrentUserMenu()) as ReactElement<{ demoSwitch: boolean }>).props.demoSwitch).toBe(true);

    vi.stubEnv("DEMO_LOGIN_ENABLED", "false");
    expect(((await CurrentUserMenu()) as ReactElement<{ demoSwitch: boolean }>).props.demoSwitch).toBe(false);
  });
});

describe("DemoAccessSection", () => {
  it("renders per request (not frozen at build time)", async () => {
    vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
    await DemoAccessSection();
    expect(mocks.connection).toHaveBeenCalledTimes(1);
  });

  it("shows the demo buttons when DEMO_LOGIN_ENABLED is 'true'", async () => {
    vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
    const result = (await DemoAccessSection()) as ReactElement;
    expect(result.type).toBe(DemoAccessButtons);
  });

  it.each([undefined, "", "false", "TRUE", "1", "yes"])("renders nothing when DEMO_LOGIN_ENABLED is %j", async (value) => {
    if (value === undefined) delete process.env.DEMO_LOGIN_ENABLED;
    else vi.stubEnv("DEMO_LOGIN_ENABLED", value);
    await expect(DemoAccessSection()).resolves.toBeNull();
  });
});

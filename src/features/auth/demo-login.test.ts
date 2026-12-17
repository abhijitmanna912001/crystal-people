// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEMO_ACCOUNTS, isDemoLoginEnabled, isDemoRole, readDemoPassword } from "./demo-login";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isDemoLoginEnabled", () => {
  it("is on only for exactly 'true'", () => {
    vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
    expect(isDemoLoginEnabled()).toBe(true);
  });

  it.each(["", "false", "TRUE", "True", "1", "yes", "on", " true", "true "])("is off for %j", (value) => {
    vi.stubEnv("DEMO_LOGIN_ENABLED", value);
    expect(isDemoLoginEnabled()).toBe(false);
  });

  it("is off when the variable is not set at all", () => {
    delete process.env.DEMO_LOGIN_ENABLED;
    expect(isDemoLoginEnabled()).toBe(false);
  });

  it("is read on every call, so a change takes effect without a rebuild", () => {
    vi.stubEnv("DEMO_LOGIN_ENABLED", "true");
    expect(isDemoLoginEnabled()).toBe(true);
    vi.stubEnv("DEMO_LOGIN_ENABLED", "false");
    expect(isDemoLoginEnabled()).toBe(false);
  });
});

describe("readDemoPassword", () => {
  it("returns the configured password", () => {
    vi.stubEnv("DEMO_PASSWORD", "some-demo-password");
    expect(readDemoPassword()).toBe("some-demo-password");
  });

  it("returns null when it is empty or missing", () => {
    vi.stubEnv("DEMO_PASSWORD", "");
    expect(readDemoPassword()).toBeNull();
    delete process.env.DEMO_PASSWORD;
    expect(readDemoPassword()).toBeNull();
  });
});

describe("demo accounts", () => {
  it("are the two synthetic people, on the reserved example.com domain", () => {
    expect(DEMO_ACCOUNTS.manager.email).toBe("marcus.hale@example.com");
    expect(DEMO_ACCOUNTS.employee.email).toBe("amara.okafor@example.com");
    for (const { email } of Object.values(DEMO_ACCOUNTS)) expect(email).toMatch(/@example\.com$/);
  });

  it("holds no password", () => {
    expect(JSON.stringify(DEMO_ACCOUNTS)).not.toMatch(/password/i);
  });

  it("accepts exactly the two role names", () => {
    expect(isDemoRole("manager")).toBe(true);
    expect(isDemoRole("employee")).toBe(true);
    for (const value of ["admin", "", "Manager", "manager ", null, undefined, 1, {}, ["manager"], "__proto__"]) {
      expect(isDemoRole(value)).toBe(false);
    }
  });
});

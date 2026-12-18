import { afterEach, describe, expect, it, vi } from "vitest";

import { hardenCookieOptions, isSupabaseAuthCookie } from "./cookies";

describe("hardenCookieOptions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("forces HttpOnly and SameSite=Lax over the library defaults", () => {
    const result = hardenCookieOptions({ httpOnly: false, sameSite: "none", path: "/", maxAge: 100 });
    expect(result).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 100 });
  });

  it("works when the library passes no options", () => {
    expect(hardenCookieOptions(undefined)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("is Secure in production and not in development", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(hardenCookieOptions({}).secure).toBe(true);
    vi.stubEnv("NODE_ENV", "development");
    expect(hardenCookieOptions({}).secure).toBe(false);
  });

  it("keeps the zero max age the library uses to delete a cookie", () => {
    expect(hardenCookieOptions({ maxAge: 0 }).maxAge).toBe(0);
  });

  it("does not modify its input", () => {
    const input = { httpOnly: false };
    hardenCookieOptions(input);
    expect(input).toEqual({ httpOnly: false });
  });
});

describe("isSupabaseAuthCookie", () => {
  it.each([
    "sb-127-auth-token",
    "sb-127-auth-token.0",
    "sb-127-auth-token.12",
    "sb-abcdefghijklmnop-auth-token",
    "sb-abcdefghijklmnop-auth-token-code-verifier",
  ])("matches the session cookie %s", (name) => {
    expect(isSupabaseAuthCookie(name)).toBe(true);
  });

  it.each([
    "theme",
    "sb-note",
    "sb-127-auth-token.x",
    "sb-127-auth-tokens",
    "xsb-127-auth-token",
    "sb-127-auth-token.0.1",
    "sb-.-auth-token",
    "",
  ])("does not match %j", (name) => {
    expect(isSupabaseAuthCookie(name)).toBe(false);
  });
});

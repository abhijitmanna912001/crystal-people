// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cookieStore: { getAll: vi.fn(), set: vi.fn() },
  createServerClient: vi.fn(),
  io: vi.fn(),
  order: [] as string[],
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => {
    mocks.order.push("cookies");
    return mocks.cookieStore;
  }),
}));
vi.mock("next/cache", () => ({
  io: async () => {
    mocks.order.push("io");
    await mocks.io();
  },
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (...args: unknown[]) => mocks.createServerClient(...args),
}));

import { createClient } from "./server";

type CookieMethods = {
  getAll: () => { name: string; value: string }[];
  setAll: (cookies: { name: string; value: string; options?: object }[]) => void;
};

function capturedCookieMethods(): CookieMethods {
  const options = mocks.createServerClient.mock.calls[0][2] as { cookies: CookieMethods };
  return options.cookies;
}

describe("createClient (server)", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_testvalue_not_a_real_key");
    mocks.createServerClient.mockReset().mockReturnValue({ fake: true });
    mocks.io.mockReset().mockResolvedValue(undefined);
    mocks.order.length = 0;
    mocks.cookieStore.getAll.mockReset().mockReturnValue([{ name: "sb-a", value: "1" }]);
    mocks.cookieStore.set.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("creates a new client from the validated URL and publishable key", async () => {
    const client = await createClient();
    expect(client).toEqual({ fake: true });
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
    expect(mocks.createServerClient.mock.calls[0][0]).toBe("http://127.0.0.1:54321");
    expect(mocks.createServerClient.mock.calls[0][1]).toBe("sb_publishable_testvalue_not_a_real_key");
  });

  it("reads cookies(), then awaits io(), BEFORE building the client (prerenders stop there)", async () => {
    await createClient();
    expect(mocks.order).toEqual(["cookies", "io"]);
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
  });

  it("builds no client when io() never resolves (a prerender)", async () => {
    mocks.io.mockReturnValue(new Promise(() => {}));
    void createClient();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it("creates a fresh client on every call (never shares one between requests)", async () => {
    await createClient();
    await createClient();
    expect(mocks.createServerClient).toHaveBeenCalledTimes(2);
  });

  it("reads this request's cookies", async () => {
    await createClient();
    expect(capturedCookieMethods().getAll()).toEqual([{ name: "sb-a", value: "1" }]);
  });

  it("writes refreshed cookies with hardened attributes", async () => {
    await createClient();
    capturedCookieMethods().setAll([
      { name: "sb-a", value: "2", options: { httpOnly: false, maxAge: 60 } },
    ]);
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "sb-a",
      "2",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", maxAge: 60, path: "/" }),
    );
  });

  it("ignores the error Next.js raises when a Server Component writes cookies", async () => {
    mocks.cookieStore.set.mockImplementation(() => {
      throw new Error("Cookies can only be modified in a Server Action or Route Handler.");
    });
    await createClient();
    expect(() =>
      capturedCookieMethods().setAll([{ name: "sb-a", value: "2", options: {} }]),
    ).not.toThrow();
  });

  it("throws a clear configuration error when the environment is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    await expect(createClient()).rejects.toThrow(/NEXT_PUBLIC_SUPABASE_URL is not set/);
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it("refuses a secret key in the public variable", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_secret_testvalue_not_a_real_key");
    await expect(createClient()).rejects.toThrow(/secret/);
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });
});

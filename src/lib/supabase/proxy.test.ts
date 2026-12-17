// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SetAll = (
  cookies: { name: string; value: string; options?: object }[],
  headers: Record<string, string>,
) => void;

const state = vi.hoisted(() => ({
  calls: [] as string[],
  claims: { data: { claims: { sub: "user-1" } }, error: null } as unknown,
  throws: false,
  refresh: null as null | {
    cookies: { name: string; value: string; options?: object }[];
    headers: Record<string, string>;
  },
  options: undefined as undefined | { cookies: { getAll: () => unknown; setAll: SetAll } },
  getSession: vi.fn(),
}));

vi.mock("@supabase/ssr", () => {
  return {
    createServerClient: (_url: string, _key: string, options: NonNullable<typeof state.options>) => {
      state.calls.push("createServerClient");
      state.options = options;
      return {
        auth: {
          getSession: state.getSession,
          getClaims: async () => {
            state.calls.push("getClaims");
            if (state.throws) throw new Error("network down");
            // A token refresh makes the library write cookies while it verifies.
            if (state.refresh) options.cookies.setAll(state.refresh.cookies, state.refresh.headers);
            return state.claims;
          },
        },
      };
    },
  };
});

import { isProtectedPath, updateSession } from "./proxy";

const ORIGIN = "http://localhost:3000";
const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(`${ORIGIN}${path}`, init);
const passedThrough = (response: Response) => response.headers.get("x-middleware-next") === "1";

describe("isProtectedPath", () => {
  it.each([
    "/manager",
    "/manager/",
    "/manager/employees/abc",
    "/employee",
    "/employee/anything/else",
    "//manager",
    "/MANAGER",
    "/Employee/x",
    "/%6danager", // "m" written as an escape
    "/%65mployee",
    "/manager/%2e%2e/%2e%2e",
    "/%E0%A4%A", // malformed escape: treated as protected
  ])("treats %s as protected", (path) => {
    expect(isProtectedPath(path)).toBe(true);
  });

  it.each(["/", "/login", "/managers", "/employees", "/manage", "/_next/static/x.js", "/about/manager"])(
    "does not protect %s",
    (path) => {
      expect(isProtectedPath(path)).toBe(false);
    },
  );
});

describe("updateSession", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_testvalue_not_a_real_key");
    state.calls = [];
    state.claims = { data: { claims: { sub: "user-1" } }, error: null };
    state.throws = false;
    state.refresh = null;
    state.options = undefined;
    state.getSession.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("anonymous visitors", () => {
    beforeEach(() => {
      state.claims = { data: null, error: { message: "Auth session missing!" } };
    });

    it.each(["/manager", "/manager/employees/abc/review/2026-03", "/employee", "/%6danager", "//manager"])(
      "are redirected from %s to /login",
      async (path) => {
        const response = await updateSession(request(path));
        expect(response.status).toBe(303);
        expect(response.headers.get("location")).toBe(`${ORIGIN}/login`);
      },
    );

    it("get no redirect parameter, even when the request carries one", async () => {
      const response = await updateSession(
        request("/manager?next=https://evil.example/&redirect=//evil.example&returnTo=/x#frag"),
      );
      const location = new URL(response.headers.get("location") ?? "");
      expect(location.origin + location.pathname).toBe(`${ORIGIN}/login`);
      expect(location.search).toBe("");
      expect(location.hash).toBe("");
    });

    it("can still open the login page and the home page", async () => {
      expect(passedThrough(await updateSession(request("/login")))).toBe(true);
      expect(passedThrough(await updateSession(request("/")))).toBe(true);
    });
  });

  describe("signed-in users", () => {
    it("pass through to protected areas", async () => {
      const response = await updateSession(request("/manager"));
      expect(passedThrough(response)).toBe(true);
      expect(response.status).toBe(200);
    });

    it("calls getClaims() right after creating the client, and never getSession()", async () => {
      await updateSession(request("/manager"));
      expect(state.calls).toEqual(["createServerClient", "getClaims"]);
      expect(state.getSession).not.toHaveBeenCalled();
    });

    it("hands the request's cookies to the client", async () => {
      await updateSession(request("/manager", { headers: { cookie: "sb-a=1; other=2" } }));
      expect(state.options?.cookies.getAll()).toEqual([
        { name: "sb-a", value: "1" },
        { name: "other", value: "2" },
      ]);
    });
  });

  describe("refreshed sessions", () => {
    const refreshed = {
      cookies: [{ name: "sb-a-auth-token", value: "new-token", options: { httpOnly: false, maxAge: 3600 } }],
      headers: { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Pragma: "no-cache" },
    };

    it("copies new cookies onto the response with hardened attributes, and sets the cache headers", async () => {
      state.refresh = refreshed;
      const response = await updateSession(request("/manager"));
      const cookie = response.headers.getSetCookie().find((c) => c.startsWith("sb-a-auth-token=new-token"));
      expect(cookie).toBeDefined();
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=lax/i);
      expect(cookie).toMatch(/Max-Age=3600/i);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("pragma")).toBe("no-cache");
      expect(passedThrough(response)).toBe(true);
    });

    it("passes the new token on to the Server Components that render next", async () => {
      state.refresh = refreshed;
      const req = request("/manager", { headers: { cookie: "sb-a-auth-token=old-token" } });
      await updateSession(req);
      expect(req.cookies.get("sb-a-auth-token")?.value).toBe("new-token");
    });

    it("keeps cookies and cache headers on a redirect too (for example a cleared session)", async () => {
      state.claims = { data: null, error: { message: "Invalid Refresh Token" } };
      state.refresh = {
        cookies: [{ name: "sb-a-auth-token", value: "", options: { maxAge: 0 } }],
        headers: refreshed.headers,
      };
      const response = await updateSession(request("/manager", { headers: { cookie: "sb-a-auth-token=stale" } }));
      expect(response.status).toBe(303);
      expect(response.headers.getSetCookie().some((c) => c.startsWith("sb-a-auth-token=;"))).toBe(true);
      expect(response.headers.get("cache-control")).toContain("no-store");
    });
  });

  describe("sessions that can not be verified", () => {
    it("treats a getClaims() error as anonymous", async () => {
      state.claims = { data: null, error: { message: "invalid JWT: signature is invalid" } };
      const response = await updateSession(request("/manager"));
      expect(response.status).toBe(303);
    });

    it("treats an error alongside claims as anonymous (never trusts partial results)", async () => {
      state.claims = { data: { claims: { sub: "user-1" } }, error: { message: "boom" } };
      expect((await updateSession(request("/manager"))).status).toBe(303);
    });

    it.each([
      ["claims without a subject, such as the anon key", { role: "anon" }],
      ["an empty subject", { sub: "" }],
      ["a non-string subject", { sub: 42 }],
    ])("treats %s as anonymous", async (_name, claims) => {
      state.claims = { data: { claims }, error: null };
      expect((await updateSession(request("/employee"))).status).toBe(303);
    });

    it("treats a getClaims() that throws (auth server unreachable) as anonymous", async () => {
      state.throws = true;
      expect((await updateSession(request("/manager"))).status).toBe(303);
    });

    it("does not let a role claim open a protected area for an unverified user", async () => {
      state.claims = { data: null, error: { message: "bad" } };
      const response = await updateSession(
        request("/manager", { headers: { cookie: "sb-a-auth-token=forged", "x-role": "manager" } }),
      );
      expect(response.status).toBe(303);
    });
  });

  describe("missing configuration", () => {
    beforeEach(() => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("fails closed: protected areas redirect to /login", async () => {
      const response = await updateSession(request("/manager"));
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(`${ORIGIN}/login`);
    });

    it("leaves public pages working, and logs a clear message", async () => {
      expect(passedThrough(await updateSession(request("/login")))).toBe(true);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("NEXT_PUBLIC_SUPABASE_URL"));
    });

    it("never creates a client", async () => {
      await updateSession(request("/manager"));
      expect(state.calls).toEqual([]);
    });
  });
});

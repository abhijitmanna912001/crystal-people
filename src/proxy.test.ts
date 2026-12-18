// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const updateSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/proxy", () => ({ updateSession }));

import { config, proxy } from "./proxy";

/** Next.js matchers are path-to-regexp patterns. This one is plain regex inside "( )". */
const matcherSource = config.matcher[0];
const matches = (path: string) => new RegExp(`^${matcherSource}$`).test(path);

describe("proxy", () => {
  it("hands every request to updateSession and returns its response", async () => {
    const response = new Response(null);
    updateSession.mockResolvedValueOnce(response);
    const request = new NextRequest("http://localhost:3000/manager");
    await expect(proxy(request)).resolves.toBe(response);
    expect(updateSession).toHaveBeenCalledWith(request);
  });
});

describe("proxy matcher", () => {
  it("is a single constant pattern", () => {
    expect(config.matcher).toHaveLength(1);
    expect(typeof matcherSource).toBe("string");
  });

  it.each([
    "/",
    "/login",
    "/manager",
    "/manager/employees/abc",
    "/manager/employees/abc/review/2026-03",
    "/employee",
    "/manager/employees/evil.png", // a file extension must not skip the proxy
    "/manager/employees/evil.svg",
    "/employee/x.ico",
    "/_next/data/build/manager.json",
    "/api/anything",
  ])("runs on %s", (path) => {
    expect(matches(path)).toBe(true);
  });

  it.each(["/_next/static/chunks/main.js", "/_next/static/css/app.css", "/_next/image", "/favicon.ico"])(
    "skips only the build asset %s",
    (path) => {
      expect(matches(path)).toBe(false);
    },
  );
});

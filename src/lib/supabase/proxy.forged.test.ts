// @vitest-environment node
//
// Uses the REAL @supabase/ssr library (nothing is mocked) with garbage and
// forged session cookies. The Supabase URL points at a closed local port, so no
// verification request can succeed: the proxy must fail closed and treat the
// visitor as anonymous. (A genuine signed-in session is checked against the
// local Supabase stack by hand, see the Task 5 report.)
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

import { updateSession } from "./proxy";

const ORIGIN = "http://localhost:3000";
// The library names the cookie after the first label of the Supabase hostname.
const COOKIE_NAME = "sb-127-auth-token";

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A well-formed JWT that nobody signed. Valid for a long time, claims to be a manager. */
function forgedJwt(alg: string, kid?: string): string {
  const header: Record<string, string> = { alg, typ: "JWT" };
  if (kid) header.kid = kid;
  const payload = {
    sub: "f0000000-0000-4000-8000-000000000001",
    role: "authenticated",
    aud: "authenticated",
    exp: 4_102_444_800, // year 2100
    app_metadata: { role: "manager" },
    user_metadata: { role: "manager" },
  };
  return `${b64url(header)}.${b64url(payload)}.forged-signature`;
}

function sessionCookie(accessToken: string): string {
  const session = {
    access_token: accessToken,
    refresh_token: "forged-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4_102_444_800,
    user: { id: "f0000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated" },
  };
  return `${COOKIE_NAME}=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
}

const protectedRequest = (cookie?: string) =>
  new NextRequest(`${ORIGIN}/manager`, cookie ? { headers: { cookie } } : undefined);

describe("updateSession with the real Supabase library and untrustworthy cookies", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_testvalue_not_a_real_key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const cases: [string, string | undefined][] = [
    ["no cookie at all", undefined],
    ["an empty cookie", `${COOKIE_NAME}=`],
    ["random text", `${COOKIE_NAME}=not-a-session`],
    ["broken base64", `${COOKIE_NAME}=base64-!!!not-base64!!!`],
    ["base64 that is not JSON", `${COOKIE_NAME}=base64-${Buffer.from("hello").toString("base64url")}`],
    ["JSON that is not a session", `${COOKIE_NAME}=base64-${Buffer.from("{}").toString("base64url")}`],
    ["a token that is not a JWT", sessionCookie("not.a.jwt")],
    ["an unsigned (alg none) token", sessionCookie(forgedJwt("none"))],
    ["a forged HS256 token", sessionCookie(forgedJwt("HS256"))],
    ["a forged ES256 token", sessionCookie(forgedJwt("ES256", "some-key-id"))],
    ["a forged RS256 token", sessionCookie(forgedJwt("RS256", "some-key-id"))],
  ];

  it.each(cases)("redirects to /login for %s", async (_name, cookie) => {
    const response = await updateSession(protectedRequest(cookie));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/login`);
  });

  it("still serves the login page for a forged cookie", async () => {
    const request = new NextRequest(`${ORIGIN}/login`, {
      headers: { cookie: sessionCookie(forgedJwt("HS256")) },
    });
    const response = await updateSession(request);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

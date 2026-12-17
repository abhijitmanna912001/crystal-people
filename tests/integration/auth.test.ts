// Real GoTrue behaviour for the seeded demo logins.
import { describe, expect, it } from "vitest";

import {
  DEMO_PASSWORD,
  EMPLOYEE_EMAIL,
  MANAGER_EMAIL,
  PUBLISHABLE_KEY,
  SUPABASE_URL,
  newClient,
  sql,
} from "../support/local-db";

function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

describe("local auth", () => {
  it("signs in the manager; the token carries no application role", async () => {
    const { data, error } = await newClient().auth.signInWithPassword({
      email: MANAGER_EMAIL,
      password: DEMO_PASSWORD,
    });
    expect(error).toBeNull();
    const claims = claimsOf(data.session?.access_token ?? "");
    expect(claims.email).toBe(MANAGER_EMAIL);
    expect(claims.role).toBe("authenticated"); // Postgres role, not an app role
    expect(JSON.stringify(claims.app_metadata ?? {})).not.toMatch(/manager/);
  });

  it("rejects a wrong password identically for known and unknown accounts", async () => {
    const known = await newClient().auth.signInWithPassword({
      email: EMPLOYEE_EMAIL,
      password: "not-the-password",
    });
    const unknown = await newClient().auth.signInWithPassword({
      email: "nobody@example.com",
      password: "not-the-password",
    });
    expect(known.error?.status).toBe(400);
    expect(unknown.error?.status).toBe(400);
    expect(known.error?.message).toBe(unknown.error?.message);
  });

  it("does not allow public sign-up", async () => {
    const before = sql("select count(*) from auth.users;");
    const { data, error } = await newClient().auth.signUp({
      email: "signup-attempt@example.com",
      password: "a-long-enough-password",
    });
    expect(error).not.toBeNull();
    expect(data.session).toBeNull();
    expect(sql("select count(*) from auth.users;")).toBe(before);
  });

  it("verifies tokens server-side: a tampered token is rejected", async () => {
    const real = (
      await newClient().auth.signInWithPassword({ email: EMPLOYEE_EMAIL, password: DEMO_PASSWORD })
    ).data.session?.access_token;
    expect(real).toBeTruthy();
    const [header, payloadPart, signature] = (real as string).split(".");
    const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString());
    payload.email = MANAGER_EMAIL;
    const forged = `${header}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${signature}`;
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${forged}` },
    });
    // GoTrue answers an invalid signature with 403 (bad_jwt); either is a refusal.
    expect([401, 403]).toContain(res.status);
  });
});

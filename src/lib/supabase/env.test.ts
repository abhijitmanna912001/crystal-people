import { afterEach, describe, expect, it, vi } from "vitest";

import { getSupabaseEnv, parseSupabaseEnv, SupabaseConfigError } from "./env";

const GOOD_URL = "http://127.0.0.1:54321";
const GOOD_KEY = "sb_publishable_testvalue_not_a_real_key";

const parse = (url: string | undefined, publishableKey: string | undefined) =>
  parseSupabaseEnv({ url, publishableKey });

/** A JWT-shaped string with the given payload and a fake signature. Built at run time. */
function fakeJwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.fake-signature`;
}

describe("parseSupabaseEnv: the URL", () => {
  it("accepts a local http URL and returns the origin", () => {
    expect(parse(GOOD_URL, GOOD_KEY).url).toBe("http://127.0.0.1:54321");
  });

  it.each(["http://localhost:54321", "http://[::1]:54321", "https://abcd.supabase.co"])(
    "accepts %s",
    (url) => {
      expect(() => parse(url, GOOD_KEY)).not.toThrow();
    },
  );

  it("accepts a trailing slash and normalises it away", () => {
    expect(parse("https://abcd.supabase.co/", GOOD_KEY).url).toBe("https://abcd.supabase.co");
  });

  it("trims surrounding whitespace", () => {
    expect(parse(`  ${GOOD_URL}\n`, GOOD_KEY).url).toBe(GOOD_URL);
  });

  it.each([undefined, "", "   "])("rejects a missing value (%j)", (url) => {
    expect(() => parse(url, GOOD_KEY)).toThrow(/NEXT_PUBLIC_SUPABASE_URL is not set/);
  });

  it.each(["not a url", "abcd.supabase.co", "://nothing", "http//127.0.0.1"])(
    "rejects a malformed URL (%j)",
    (url) => {
      expect(() => parse(url, GOOD_KEY)).toThrow(/NEXT_PUBLIC_SUPABASE_URL is not a valid URL/);
    },
  );

  it.each(["ftp://abcd.supabase.co", "javascript:alert(1)", "file:///etc/passwd"])(
    "rejects a non-http protocol (%s)",
    (url) => {
      expect(() => parse(url, GOOD_KEY)).toThrow(SupabaseConfigError);
    },
  );

  it("rejects plain http for a remote host", () => {
    expect(() => parse("http://abcd.supabase.co", GOOD_KEY)).toThrow(/must use https/);
  });

  it("rejects credentials in the URL", () => {
    expect(() => parse("https://user:pass@abcd.supabase.co", GOOD_KEY)).toThrow(
      /username or password/,
    );
  });

  it.each(["https://abcd.supabase.co/rest/v1", "https://abcd.supabase.co?x=1", "https://abcd.supabase.co/#top"])(
    "rejects a path, query or fragment (%s)",
    (url) => {
      expect(() => parse(url, GOOD_KEY)).toThrow(/origin only/);
    },
  );
});

describe("parseSupabaseEnv: the key", () => {
  it("accepts a publishable key unchanged", () => {
    expect(parse(GOOD_URL, GOOD_KEY).publishableKey).toBe(GOOD_KEY);
  });

  it("accepts a legacy anon JWT", () => {
    const anon = fakeJwt({ role: "anon", iss: "supabase-demo" });
    expect(parse(GOOD_URL, anon).publishableKey).toBe(anon);
  });

  it.each([undefined, "", "  "])("rejects a missing value (%j)", (key) => {
    expect(() => parse(GOOD_URL, key)).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set/);
  });

  it("rejects a key with whitespace inside", () => {
    expect(() => parse(GOOD_URL, "sb_publishable_abc def")).toThrow(/spaces or line breaks/);
  });

  it("rejects a Supabase secret key, because this variable ships to the browser", () => {
    expect(() => parse(GOOD_URL, "sb_secret_testvalue_not_a_real_key")).toThrow(/secret/);
  });

  it("rejects a legacy service_role JWT", () => {
    expect(() => parse(GOOD_URL, fakeJwt({ role: "service_role" }))).toThrow(/secret/);
  });

  it("never repeats the offending value in its message", () => {
    const secret = "sb_secret_do_not_print_this_value";
    let message = "";
    try {
      parse(GOOD_URL, secret);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe("");
    expect(message).not.toContain(secret);
    expect(message).not.toContain("do_not_print");
  });

  it("does not misread a string that merely looks like a JWT", () => {
    expect(() => parse(GOOD_URL, "aaa.bbb.ccc")).not.toThrow();
  });
});

describe("errors", () => {
  it("is a SupabaseConfigError that points at .env.example", () => {
    try {
      parse(undefined, GOOD_KEY);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SupabaseConfigError);
      expect((error as Error).message).toContain(".env.example");
    }
  });
});

describe("getSupabaseEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the two public variables from the environment", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", GOOD_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", GOOD_KEY);
    expect(getSupabaseEnv()).toEqual({ url: GOOD_URL, publishableKey: GOOD_KEY });
  });

  it("throws when the URL is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", GOOD_KEY);
    expect(() => getSupabaseEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("throws when the key is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", GOOD_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(() => getSupabaseEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });
});

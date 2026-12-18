// @vitest-environment node
import { describe, expect, it } from "vitest";

import { readProviderConfig, readSupabaseConfig, type Getenv } from "./config.ts";

const env = (values: Record<string, string>): Getenv => (name) => values[name];

const PROVIDER = { OPENAI_API_KEY: "test-key-not-real", OPENAI_MODEL: "test-model-not-real" };

describe("readProviderConfig", () => {
  it("reads the key and model, and defaults the base URL to OpenAI", () => {
    const result = readProviderConfig(env(PROVIDER));
    expect(result).toEqual({
      ok: true,
      value: { apiKey: "test-key-not-real", model: "test-model-not-real", baseUrl: "https://api.openai.com" },
    });
  });

  it("accepts a local mock server as the base URL", () => {
    const result = readProviderConfig(env({ ...PROVIDER, OPENAI_BASE_URL: "http://host.docker.internal:54399" }));
    expect(result.ok && result.value.baseUrl).toBe("http://host.docker.internal:54399");
  });

  it.each([
    [{ OPENAI_MODEL: "m" }, "missing_api_key"],
    [{ OPENAI_API_KEY: "", OPENAI_MODEL: "m" }, "missing_api_key"],
    [{ OPENAI_API_KEY: "has space", OPENAI_MODEL: "m" }, "invalid_api_key"],
    [{ OPENAI_API_KEY: "tab\tkey", OPENAI_MODEL: "m" }, "invalid_api_key"],
    [{ OPENAI_API_KEY: "key\u0000", OPENAI_MODEL: "m" }, "invalid_api_key"],
    [{ OPENAI_API_KEY: "k".repeat(513), OPENAI_MODEL: "m" }, "invalid_api_key"],
    [{ OPENAI_API_KEY: "k" }, "missing_model"],
    [{ OPENAI_API_KEY: "k", OPENAI_MODEL: "" }, "missing_model"],
    [{ OPENAI_API_KEY: "k", OPENAI_MODEL: "not a model" }, "invalid_model"],
    [{ OPENAI_API_KEY: "k", OPENAI_MODEL: "m", OPENAI_BASE_URL: "https://evil.example" }, "invalid_base_url"],
    [{ OPENAI_API_KEY: "k", OPENAI_MODEL: "m", OPENAI_BASE_URL: "http://api.openai.com" }, "invalid_base_url"],
    [{ OPENAI_API_KEY: "k", OPENAI_MODEL: "m", OPENAI_BASE_URL: "http://10.0.0.1:80" }, "invalid_base_url"],
  ] as const)("reports %j as %s", (values, problem) => {
    const result = readProviderConfig(env(values as Record<string, string>));
    expect(result.ok ? null : result.error).toBe(problem);
  });

  it("checks the key before the model before the URL, and names only the setting, never the value", () => {
    const result = readProviderConfig(env({ OPENAI_API_KEY: "secret value with spaces", OPENAI_MODEL: "bad model", OPENAI_BASE_URL: "https://evil.example" }));
    expect(result).toEqual({ ok: false, error: "invalid_api_key" });
    expect(JSON.stringify(result)).not.toContain("secret value");
  });
});

describe("readSupabaseConfig", () => {
  const base = { SUPABASE_URL: "http://kong:8000" };

  it("prefers the new JSON key dictionaries", () => {
    const result = readSupabaseConfig(
      env({
        ...base,
        SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_x"}',
        SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}',
        SUPABASE_ANON_KEY: "legacy-anon",
        SUPABASE_SERVICE_ROLE_KEY: "legacy-service",
      }),
    );
    expect(result).toEqual({ ok: true, value: { url: "http://kong:8000", publishableKey: "sb_publishable_x", secretKey: "sb_secret_x" } });
  });

  it("falls back to the legacy single keys", () => {
    const result = readSupabaseConfig(env({ ...base, SUPABASE_ANON_KEY: "legacy-anon", SUPABASE_SERVICE_ROLE_KEY: "legacy-service" }));
    expect(result.ok && [result.value.publishableKey, result.value.secretKey]).toEqual(["legacy-anon", "legacy-service"]);
  });

  it("falls back when a dictionary is not JSON or has no default key", () => {
    const result = readSupabaseConfig(
      env({ ...base, SUPABASE_PUBLISHABLE_KEYS: "not json", SUPABASE_SECRET_KEYS: '{"other":"x"}', SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" }),
    );
    expect(result.ok && [result.value.publishableKey, result.value.secretKey]).toEqual(["a", "s"]);
  });

  it("normalizes the URL (no trailing slash)", () => {
    const result = readSupabaseConfig(env({ SUPABASE_URL: "https://abc.supabase.co/", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s" }));
    expect(result.ok && result.value.url).toBe("https://abc.supabase.co");
  });

  it.each([
    [{}, "missing_url"],
    [{ SUPABASE_URL: "" }, "missing_url"],
    [{ SUPABASE_URL: "not a url" }, "invalid_url"],
    [{ SUPABASE_URL: "ftp://x" }, "invalid_url"],
    [{ SUPABASE_URL: "https://user:pass@x.supabase.co" }, "invalid_url"],
    [{ SUPABASE_URL: "http://kong:8000", SUPABASE_SERVICE_ROLE_KEY: "s" }, "missing_publishable_key"],
    [{ SUPABASE_URL: "http://kong:8000", SUPABASE_ANON_KEY: "a" }, "missing_secret_key"],
  ] as const)("reports %j as %s", (values, problem) => {
    const result = readSupabaseConfig(env(values as Record<string, string>));
    expect(result.ok ? null : result.error).toBe(problem);
  });
});

// Turns environment variables into validated configuration.
//
// This file and index.ts are the only places that name a secret. The caller
// passes a `get` function (index.ts passes Deno.env.get), so this file touches
// no global, and the tests can feed it any values.
//
// Two groups, both supplied by the Edge Function runtime and never by Next.js,
// the browser, Vercel or Git:
//   * Provider secrets that YOU set (OPENAI_API_KEY, OPENAI_MODEL,
//     OPENAI_BASE_URL). Locally they come from supabase/functions/.env;
//     hosted, from `supabase secrets set` (a manual step this project has not
//     done and does not do).
//   * Supabase variables that the runtime INJECTS (SUPABASE_URL, the key
//     dictionaries, and the legacy anon / service_role keys).
//
// A problem is reported as a short code naming WHICH setting is wrong, never its
// value, so it is safe to log.

import { isValidModelId, resolveOpenAiBaseUrl } from "../_shared/openai-request.ts";
import { err, ok, type Result } from "../_shared/result.ts";
import { hasStrippableCharacters } from "../_shared/text.ts";

export type Getenv = (name: string) => string | undefined;

// ---------------------------------------------------------------------------
// Provider (OpenAI) configuration
// ---------------------------------------------------------------------------

export type ProviderConfig = { apiKey: string; model: string; baseUrl: string };

export type ProviderProblem =
  | "missing_api_key"
  | "invalid_api_key"
  | "missing_model"
  | "invalid_model"
  | "invalid_base_url";

export function readProviderConfig(get: Getenv): Result<ProviderConfig, ProviderProblem> {
  const apiKey = get("OPENAI_API_KEY");
  if (apiKey === undefined || apiKey === "") return err("missing_api_key");
  // A key with whitespace or a control character could inject a header.
  if (/\s/.test(apiKey) || hasStrippableCharacters(apiKey) || apiKey.length > 512) return err("invalid_api_key");

  const model = get("OPENAI_MODEL");
  if (model === undefined || model === "") return err("missing_model");
  if (!isValidModelId(model)) return err("invalid_model");

  const baseUrl = resolveOpenAiBaseUrl(get("OPENAI_BASE_URL"));
  if (!baseUrl.ok) return err("invalid_base_url");

  return ok({ apiKey, model, baseUrl: baseUrl.value });
}

// ---------------------------------------------------------------------------
// Supabase configuration (injected by the runtime)
// ---------------------------------------------------------------------------

export type SupabaseConfig = {
  /** The API gateway, without a trailing slash. */
  url: string;
  /** For the caller's own requests. RLS applies. */
  publishableKey: string;
  /** For the narrow service-role writes. Never leaves this function. */
  secretKey: string;
};

export type SupabaseProblem = "missing_url" | "invalid_url" | "missing_publishable_key" | "missing_secret_key";

/** Reads one key from the JSON dictionary the runtime injects (`{ "default": "..." }`), else the legacy single key. */
function pickKey(get: Getenv, dictionaryName: string, legacyName: string): string | undefined {
  const raw = get(dictionaryName);
  if (raw !== undefined && raw !== "") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        const value = (parsed as Record<string, unknown>).default;
        if (typeof value === "string" && value !== "") return value;
      }
    } catch {
      // Not JSON: fall through to the legacy variable.
    }
  }
  const legacy = get(legacyName);
  return legacy === undefined || legacy === "" ? undefined : legacy;
}

export function readSupabaseConfig(get: Getenv): Result<SupabaseConfig, SupabaseProblem> {
  const rawUrl = get("SUPABASE_URL");
  if (rawUrl === undefined || rawUrl === "") return err("missing_url");
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return err("invalid_url");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" || url.password !== "") {
    return err("invalid_url");
  }

  const publishableKey = pickKey(get, "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  if (publishableKey === undefined) return err("missing_publishable_key");
  const secretKey = pickKey(get, "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  if (secretKey === undefined) return err("missing_secret_key");

  return ok({ url: url.origin + url.pathname.replace(/\/+$/, ""), publishableKey, secretKey });
}

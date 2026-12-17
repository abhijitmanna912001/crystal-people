// Validated Supabase configuration. The two values are PUBLIC by design: they
// are `NEXT_PUBLIC_` variables, which Next.js inlines into the browser bundle,
// so nothing secret may ever be put in them. The checks below reject the two
// mistakes that would leak a secret that way: a Supabase secret key
// (`sb_secret_...`) and a legacy `service_role` key.
//
// Error messages name the variable and the problem. They never repeat the
// value, so a mistyped secret does not end up in a log.

/** A missing or invalid Supabase setting. The message is safe to log. */
export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseConfigError";
  }
}

export type SupabaseEnv = {
  /** The project's origin, for example "http://127.0.0.1:54321". No path, no trailing slash. */
  url: string;
  /** The publishable (or legacy anon) key. Public by design. */
  publishableKey: string;
};

export type RawSupabaseEnv = {
  url: string | undefined;
  publishableKey: string | undefined;
};

const URL_VARIABLE = "NEXT_PUBLIC_SUPABASE_URL";
const KEY_VARIABLE = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY";
const HELP = "Copy .env.example to .env.local and fill it in (see docs/supabase.md).";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function fail(message: string): never {
  throw new SupabaseConfigError(`${message} ${HELP}`);
}

/**
 * True for a legacy JWT-style key whose payload says it is the service-role
 * key. Anything that does not decode is simply "not a service-role JWT".
 */
function isServiceRoleJwt(key: string): boolean {
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replaceAll("-", "+").replaceAll("_", "/");
    const payload: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return (
      typeof payload === "object" &&
      payload !== null &&
      (payload as { role?: unknown }).role === "service_role"
    );
  } catch {
    return false;
  }
}

function parseUrl(value: string | undefined): string {
  if (value === undefined || value.trim() === "") {
    fail(`${URL_VARIABLE} is not set.`);
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return fail(`${URL_VARIABLE} is not a valid URL.`);
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    fail(`${URL_VARIABLE} must start with https:// (or http:// for a local stack).`);
  }
  // Plain http would send the user's session over the network in the clear.
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) {
    fail(`${URL_VARIABLE} must use https:// unless it points at this machine (localhost or 127.0.0.1).`);
  }
  if (url.username !== "" || url.password !== "") {
    fail(`${URL_VARIABLE} must not contain a username or password.`);
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    fail(`${URL_VARIABLE} must be the project origin only, with no path, query or fragment.`);
  }
  return url.origin;
}

function parseKey(value: string | undefined): string {
  if (value === undefined || value.trim() === "") {
    fail(`${KEY_VARIABLE} is not set.`);
  }
  const key = value.trim();

  if (/\s/.test(key)) {
    fail(`${KEY_VARIABLE} must not contain spaces or line breaks.`);
  }
  // These two are SECRET keys. This variable is shipped to every browser.
  if (key.startsWith("sb_secret_") || isServiceRoleJwt(key)) {
    fail(
      `${KEY_VARIABLE} holds a secret (service-role) key. It would be sent to every browser. ` +
        "Use the publishable key instead, and never put a secret key in this app.",
    );
  }
  return key;
}

/** Validates raw values. Pure, so it can be tested without touching `process.env`. */
export function parseSupabaseEnv(raw: RawSupabaseEnv): SupabaseEnv {
  return { url: parseUrl(raw.url), publishableKey: parseKey(raw.publishableKey) };
}

/**
 * Reads and validates the configuration from the environment. Throws
 * `SupabaseConfigError` when it is missing or unsafe.
 *
 * The two `process.env.NEXT_PUBLIC_*` reads must stay LITERAL (no dynamic key
 * lookup, no destructuring of `process.env`): Next.js only inlines a public
 * variable when it can see the whole name in the source.
 */
export function getSupabaseEnv(): SupabaseEnv {
  return parseSupabaseEnv({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
}

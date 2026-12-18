// generate-insight: Supabase Edge Function entry point.
//
// The ONLY file that reads the environment (Deno.env), builds the real ports, and
// prints a log line. Everything else is pure and unit-tested in Node. The request
// logic is in handler.ts.
//
// Secrets this file reads, and where each lives:
//   OPENAI_API_KEY, OPENAI_MODEL, OPENAI_BASE_URL (optional)
//        Edge Function secrets only. Locally: supabase/functions/.env (git-ignored).
//        Never in Next.js, the browser, Vercel, Git or CI.
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEYS, SUPABASE_SECRET_KEYS (and the legacy
//   SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY)
//        Injected by the Supabase runtime. Never copied into any file.
// None of them is ever returned in a response or written to a log. The platform
// checks the JWT before this code runs (config.toml: verify_jwt = true), and the
// handler checks it again.

import { readProviderConfig, readSupabaseConfig } from "./config.ts";
import { handleRequest, type Deps, type LogEvent } from "./handler.ts";
import { createRestClient } from "./supabase-rest.ts";

// The Supabase Edge runtime provides Deno. The project type-checks with tsc,
// which does not know it, so the two members used here are declared.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const get = (name: string): string | undefined => Deno.env.get(name);

const supabase = readSupabaseConfig(get);
const provider = readProviderConfig(get);

/** SHA-256 of the manager's id, as a short hex token. OpenAI sees this, never a name or email. */
async function safetyId(managerId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`crystal-people:manager:${managerId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `m_${Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

// If the Supabase variables are missing the function can not do anything useful,
// but it still answers every request with the same safe error, and says why in
// the log (the name of the setting, never a value).
const rest = supabase.ok ? createRestClient(supabase.value, (url, init) => fetch(url, init)) : null;

function unavailable(message: string): Deps["admin"] {
  const fail = async (): Promise<never> => {
    throw new Error(message);
  };
  return {
    startRun: fail,
    recordProviderRequests: fail,
    failRun: fail,
    createDraft: fail,
  };
}

const deps: Deps = {
  provider: !supabase.ok
    ? { ok: false, problem: "supabase_config" }
    : provider.ok
      ? { ok: true, value: provider.value }
      : { ok: false, problem: provider.error },
  authenticate: (token) => (rest ? rest.authenticate(token) : Promise.reject(new Error("supabase_config"))),
  forUser: (token) => {
    if (!rest) throw new Error("supabase_config");
    return rest.forUser(token);
  },
  admin: rest ? rest.admin : unavailable("supabase_config"),
  fetchFn: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
  now: () => Date.now(),
  newRequestId: () => crypto.randomUUID(),
  safetyId,
  // One JSON object per line. LogEvent lists the only fields that can appear.
  log: (event: LogEvent) => console.log(JSON.stringify(event)),
};

Deno.serve((request: Request) => handleRequest(request, deps));

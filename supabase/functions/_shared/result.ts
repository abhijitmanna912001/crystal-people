// A tiny success/failure type shared by every module in this folder.
//
// PURE SHARED CODE. Everything in `supabase/functions/_shared/` is imported by
// the Deno Edge Function and, later, by Next.js. So these files:
//   * use only web-standard APIs (fetch, URL, AbortController, TextEncoder);
//   * import each other with explicit ".ts" extensions (Deno requires them);
//   * never touch Deno.*, process.*, node:*, npm:/jsr: specifiers, the DOM, or
//     any secret. Callers pass in anything environment-specific (the API key,
//     fetch, the clock) as an argument.
// `shared-modules.test.ts` enforces these rules.

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function err<E>(error: E): { ok: false; error: E } {
  return { ok: false, error };
}

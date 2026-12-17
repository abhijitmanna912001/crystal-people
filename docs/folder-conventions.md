# Folder conventions

Crystal People uses the Next.js App Router with Cache Components enabled.
This page records the rules that keep server and client code separate.

## Layout

```
src/
  app/            Routes, layouts, loading/error UI. Thin: compose features.
  components/
    ui/           shadcn/ui primitives (added when shadcn is initialised)
    layout/       App shells, navigation, user menu
    shared/       KpiCard, ScoreBadge, EmptyState, skeletons, ...
    motion/       Thin client wrappers around Motion
  features/       One folder per domain: auth, employees, reviews,
                  analytics, insights
  lib/            Cross-cutting helpers (Supabase clients, auth session, env)
  types/          Shared types (generated database types later)
docs/             Project documentation
```

Directories that hold only a `.gitkeep` are placeholders for later phases.

## File naming inside `features/<name>/`

| File | Rule |
|---|---|
| `queries.ts` | Starts with `import "server-only"`. Request-time reads under the user's Supabase session. **Never** uses `use cache`. |
| `actions.ts` | Starts with `"use server"`. Mutations. Every action validates input with Zod and re-checks authorization itself. |
| `schema.ts` | Plain Zod. Imported by both forms (client) and actions (server). |
| `sections/*.tsx` | Async Server Components that fetch data. They are the targets of `<Suspense>`. |
| `*.tsx` with `"use client"` | Leaf components only: forms, charts, filters, animation wrappers. |

## Rendering rules

1. Server Components by default. Add `"use client"` only for state, effects,
   browser APIs, event handlers, forms, charts or animation.
2. Layouts are **not async** and never read `cookies()`, `headers()`,
   `params` or `searchParams` at the top level. Doing so blocks the whole
   route's static shell.
3. Request-specific work (session, role, database reads) happens inside
   components wrapped in `<Suspense>`. Pass `params` and `searchParams` down
   as promises and `await` them inside the boundary.
4. No segment configs `dynamic`, `revalidate`, `fetchCache` or `runtime`.
   Cache Components does not support them.

## Caching rules

- No `use cache`, `use cache: private` or `use cache: remote` anywhere in the
  initial implementation (strict initial policy).
- All employee and manager data is read with the user's Supabase JWT, so
  Postgres RLS is evaluated on every request. Nothing RLS-protected, no access
  token, and no user-specific result is ever put in a shared cache.
- `React.cache()` is allowed for per-request deduplication only.
- `revalidatePath`, `revalidateTag` and `updateTag` are allowed. They
  invalidate; they do not cache.

### Enforcement: `npm run check:cache-boundaries`

A static check (`scripts/check-cache-boundaries.mjs`, rules in
`scripts/cache-boundaries/policy.mjs`) fails with `file:line:column` when code
adds caching the architecture does not approve. It parses code with the
TypeScript compiler API, so words in comments and strings never trigger it.
Its tests run with `npm run test:scripts`.

| Rule | Forbids |
|---|---|
| `use-cache-directive` | Any `use cache` directive until its location is approved in `policy.mjs`. `use cache: remote` is never approved. |
| `unstable-cache` | Any `unstable_cache` use. |
| `cache-api-outside-approved-scope` | `cacheLife` or `cacheTag` outside an approved file. |
| `cache-scope-request-api` | `cookies()`, `headers()`, `connection()`, `searchParams` inside a shared scope. |
| `cache-scope-protected-data` | Supabase or auth modules, feature `queries`, tokens, user ids and RLS tables inside a shared scope. |
| `cache-scope-missing-cachelife` | An approved scope with no explicit `cacheLife()`. |
| `segment-config` | `export const` or `export let` of `dynamic`, `revalidate`, `fetchCache`, `runtime`, `experimental_ppr`, `dynamicParams` or `preferredRegion` in route files under `src/app/`. Supported options (`maxDuration`, `prefetch`, `instant`, `ensureStatic`, `generateStaticParams`, metadata) are allowed. |
| `fetch-cache-option` | `fetch` with `cache: "force-cache"` or a `next` option. |
| `cache-library` | `lru-cache`, Redis clients and similar. |
| `module-level-cache` | A top-level `Map` or `{}` named `*cache*` or `*memo*` in server code. |
| `public-cache-header` | `s-maxage`, `stale-while-revalidate`, or `public` with `max-age`. |
| `next-config` | Reads only the top-level members of the exported config object (and the members directly inside its `experimental` object). Requires the literal `cacheComponents: true` at the top level. Rejects `experimental.cacheComponents` (legacy location, never accepted as proof), `cacheHandler`, `cacheHandlers`, `staleTimes`, `useCache` and `dynamicIO`. Unrelated nested keys are ignored. A missing `partialPrefetching: true` is a warning only. |
| `next-config-unverifiable` | A config the checker cannot read: a spread, a computed key, a wrapper call, a function, an imported or `let` config, no export, or more than one export form (for example `export default` plus `module.exports`, where the one Next.js loads cannot be determined). It fails instead of guessing. |
| `parse-error` | Any syntax error, with its exact line and column. A file that does not parse can hide a real violation (for example behind an unterminated comment), so it never counts as clean. |
| `unreadable-file`, `unreadable-directory`, `analysis-failed` | A file or directory that cannot be read, or a checker crash on a file. Each names the exact path and fails the run. |
| `skipped-symlink` | **Warning only.** A symbolic link that could hide code was not followed. |

The whole repository is scanned except an explicit, documented exclusion list
(`EXCLUDED` in `policy.mjs`), so new directories are never skipped silently.
Nothing is skipped without a report: unreadable paths and crashes fail, and
symbolic links produce warnings.

### What the check guarantees, and what it cannot

**Guarantees** (for every scanned file, as long as it parses and can be read):

- No `use cache` directive of any variant appears outside a location approved
  in `policy.mjs`, and `use cache: remote` never appears. Both approval lists
  (`sharedCacheAllowedIn`, `privateCacheAllowedIn`) are empty, and a test
  fails if they are not, so approving anything needs an explicit test change.
- `unstable_cache` does not appear anywhere (by name, alias, re-export or
  `require`).
- A file that cannot be parsed, read or analyzed fails the run. It is never
  counted as clean.
- `next.config` sets the literal `cacheComponents: true` at the top level of
  an exported object the checker can read.

**It does not guarantee, and cannot detect:**

1. **Indirect data flow between files.** It analyzes one file at a time. A
   cached function that calls a helper in another file which reads cookies, a
   session or an RLS table is not seen. Next.js itself rejects request APIs
   inside cache scopes, but sometimes only at run time (`next start`).
2. **Bracket property access.** `session["access_token"]` and
   `ns["unstable_cache"]` are not detected. Dot access is.
3. **Constant-based table names.** Only a string literal passed to `.from()`
   is matched against the protected tables. `.from(TABLE)`,
   `const { from } = client` and `client["from"]("employees")` are not.
4. **Namespace `cacheLife` access.** After `import * as c from "next/cache"`,
   `c.cacheLife()` and `c.cacheTag()` are not flagged by
   `cache-api-outside-approved-scope`, which tracks named imports. The cache
   scope that would give them meaning still needs approval.
5. **Private cache approval.** Approving a file for `use cache: private`
   exempts it from the request-API and protected-data checks, because a
   private scope is per-user and reused only in the browser. The checker then
   enforces only an explicit `cacheLife()`. Approving such a file means
   trusting it. Approve the exact file path, not a directory, and back it
   with isolation and freshness tests. Shared approvals keep every check.
6. **Name-based heuristics.** `module-level-cache` only sees module-level
   `Map`, `Set` or empty-container variables whose name contains `cache` or
   `memo`. Protected identifiers (`email`, `userId`, ...) are matched by exact
   name, which can flag harmless values inside an approved shared scope.
7. **The config as written, not as resolved.** It does not track a config
   mutated after it is declared, and it rejects wrapper functions instead of
   evaluating them. It validates the text, not Next.js's final merged config.
8. **Segment config coverage.** Only `export const` and `export let` in route
   files under `src/app/` are checked. `export { x as dynamic }` and a
   root-level `app/` directory are not. The server-code heuristics
   (`module-level-cache`, `fetch-cache-option`, `public-cache-header`) cover
   `src/` and `supabase/functions/` only. `CDN-Cache-Control: max-age=60` is
   not recognized.
9. **Symbolic links** are not followed (they are reported as warnings).

This check is an extra safeguard, **not** a security boundary. It cannot prove
that a value is user-independent or follow data across files, and a clean run
means "none of the patterns above were found", not "nothing is cached
unsafely". Postgres RLS and server-side authorization remain the real
protection.

## Authorization hierarchy

| Layer | Role |
|---|---|
| Postgres RLS, grants, constraints, triggers | The real security boundary |
| `requireRole()` in server queries and actions, Edge Function verification | Server-side authorization |
| `proxy.ts`, `RoleGuard`, redirects, hidden UI, hard navigation | UX and defence-in-depth only. Never relied on for authorization. |

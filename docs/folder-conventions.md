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

## Demo review session (Checkpoint 5)

Until Supabase is connected, reviews a manager creates or edits exist only in
the browser tab's memory. Nothing is written to a database, cookies,
`localStorage` or `sessionStorage`, and every screen that shows or saves a
review says so (`features/reviews/demo-messages.ts`).

### How it works

- `ReviewSessionProvider` (`features/reviews/review-session.tsx`) wraps only
  `children` inside the synchronous manager layout. It starts empty on the
  server and in the browser, so the first client render matches the server HTML.
- It stores an overlay: the reviews created or edited in this session, keyed by
  employee and month. It never stores a copy of the base data.
- A Server Component page validates its params and passes plain data down. A
  small Client Component merges the overlay over that data with the pure
  `mergeReviews(base, overlay)` and renders with the same pure helpers the
  server used: `TeamOverviewClient` (dashboard), `EmployeeReviewsPanel`
  (employee page) and `ReviewForm` (create / edit). Because the dashboard and
  the employee page read the same overlay, a save shows up in both at once.
- Business rules are pure and have no React in them: `review-rules.ts` (review
  window, create, update, merge), `review-history.ts` (timeline and overview)
  and `validate-review.ts` (form fields). They are the part that survives the
  move to Supabase. The form validates by hand because no schema library is
  installed yet. When Server Actions arrive, add the Zod `schema.ts` from the
  table above and keep these helpers behind it.

### Rules for new code

1. **Client props carry only what the screen shows.** The dashboard receives
   id, name, job title and department (no email, no feedback text). The
   employee page keeps the profile on the server and gives the client panel
   the employee id, start month and that employee's reviews. The form receives
   ids, the name for its heading, the month and one review.
2. **Client modules must not import `features/reviews/mock-data.ts`.** It holds
   the whole synthetic dataset and would ship it to the browser. Fixed period
   constants live in `review-period.ts`; import those. After a build, check:
   `grep -rl "placeholder text for the synthetic demo" .next/static/chunks`
   must print nothing.
3. **No browser storage and no module-level mutable state** for demo data.
   The cache-boundary check only catches module-level maps named like caches,
   so this one is a review rule.
4. **Review routes validate on the server.** `review/[month]` calls
   `validateReviewMonth` and `notFound()`; `generateStaticParams` prerenders
   every employee and reviewable month (about 180 small pages). An id or month
   outside that list ends in not-found, with the same "first request returns
   200, later requests 404" limitation as the employee page.

### Cache Components keeps left pages mounted

With `cacheComponents: true`, Next.js does not unmount a page you navigate
away from. It keeps it in the DOM, hidden, with its state, and runs its effect
cleanups. Three consequences shape this feature:

- **Do not use "on mount" to mean "once".** The saved-review message is
  derived from the provider each render. The provider watches `usePathname()`:
  it clears the message when the path is anything but that employee's page, and
  it clears every change when the path leaves `/manager`. That is how "changes
  last until you reload or leave the manager area" stays true even though the
  manager layout may stay mounted.
- **Do not set state in an effect to react to the path.** The provider adjusts
  its own state during render when the path changes (React's pattern for state
  derived from props). The `react-hooks/set-state-in-effect` lint rule rejects
  the effect version.
- **The form is rebuilt, not patched.** `ReviewForm` gives its body a `key`
  and bumps it in two cases: when the route is hidden (an effect cleanup), so
  coming back never shows an old draft, and when the review stored for its
  employee and month changes (a render-time check on the provider's overlay,
  which also runs while the route is hidden). The second case is why a form
  opened again after Reset demo changes is a fresh Create form. It is skipped
  once the manager has started typing, choosing or saving. That keeps a draft
  safe from a change made elsewhere (the form then turns into an edit, see
  `handleSubmit`) and means a save, which itself changes the stored review,
  never rebuilds the form it came from.

Tests for this feature: unit and component tests sit next to the code
(`review-rules`, `review-history`, `validate-review`, `review-session*`,
`review-form`, `employee-reviews-panel`, `team-overview-client`, and others).
`e2e/employee-reviews.spec.ts` covers create, edit, cancel, validation,
duplicate prevention, reset, reload, leaving the manager area, not-found
routes, keyboard use, document structure and the 375, 768 and 1280 px layouts.
Because a reload or `page.goto` discards the session, those tests use
`page.goto` only to start and then move with clicks.

## Authorization hierarchy

| Layer | Role |
|---|---|
| Postgres RLS, grants, constraints, triggers | The real security boundary |
| `requireRole()` in server queries and actions, Edge Function verification | Server-side authorization |
| `proxy.ts`, `RoleGuard`, redirects, hidden UI, hard navigation | UX and defence-in-depth only. Never relied on for authorization. |

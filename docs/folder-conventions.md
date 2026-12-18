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

`src/features/insights/` follows the same file rules, split by audience so the
employee's page can not reach manager code:

| Files | Audience |
|---|---|
| `queries.ts`, `actions.ts`, `editing.ts`, `generation.ts`, `generation-status.ts`, `insight-panel*.tsx`, `insight-editor.tsx`, `generate-insight-button.tsx`, `generation-notice.tsx`, `insight-workspace.tsx` | **Manager only.** Imported only by the manager's employee page |
| `my-insight-queries.ts`, `my-insight-view.ts`, `my-insight-panel.tsx`, `my-insight-section.tsx` | **Employee.** No argument from the request, no client component, no import of anything above |
| `insight-view.ts`, `insight-content-view.tsx` | Shared, pure or server-rendered; no link or id leaves them unless the caller asks |

`src/lib/security-guards.test.ts` fails if the employee side reaches a manager-only file.

## File naming inside `features/<name>/`

| File | Rule |
|---|---|
| `queries.ts` | Starts with `import "server-only"`. Request-time reads under the user's Supabase session. **Never** uses `use cache`. |
| `actions.ts` | Starts with `"use server"`. Mutations. Every action re-checks authentication and role itself, then re-validates its input with the same plain validator functions the form uses (`validate-review.ts`, `review-rules.ts`). The project has no Zod dependency. |
| `validate-*.ts` | Plain, dependency-free validator functions. Imported by both forms (client) and actions (server), so the browser and the server apply the same rules. The database constraints and triggers then check again. |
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

## Reviews and the database (Checkpoint 6)

Reviews and employees live in Postgres. Nothing is kept in browser memory,
cookies, `localStorage` or `sessionStorage`, and no page is prerendered with
people or review data in it. The earlier in-memory demo session (a provider
that overlaid unsaved changes on a synthetic dataset) is gone.

### How it works

- **Reads** go through `features/employees/queries.ts` and
  `features/reviews/queries.ts`. They are `server-only`, use the signed-in
  user's own Supabase client, so Postgres RLS decides which rows come back,
  and start by stating who may ask (`requireRole("manager")` or
  `requireEmployee()`). They never use `use cache`. `React.cache` only
  de-duplicates inside one request.
- **Pages** are thin and synchronous. Each wraps an async section in
  `<Suspense>` and passes `params` and `searchParams` down as promises
  (`TeamOverview`, `EmployeeDetailSection`, `ReviewFormSection`). The sections
  read the database for this request, so none of their data can be part of the
  prerendered page. There is no `generateStaticParams`: the ids are database
  rows.
- **Saving** is the `saveReview` Server Action (`features/reviews/actions.ts`).
  It checks the caller from the session, requires the manager role from the
  `employees` table, validates the input with the same pure helpers the form
  uses (`validate-review.ts`, `review-rules.ts`), and writes as the user. It
  never sends a reviewer: a database trigger derives `reviewer_id`. On success it
  calls `revalidatePath` and redirects to the employee page with
  `?saved=created|edited&month=YYYY-MM`, which the server validates before it
  shows a confirmation. Only failures return.
- **The review period is data.** It is the single row in `review_settings`. The
  pure functions that depend on it (`getReviewableMonths`, `validateReviewMonth`,
  `buildReviewTimeline`) take it as a required argument and have no default.
- **Business rules stay pure**, with no React and no I/O: `review-rules.ts`
  (review window, content type), `review-history.ts` (timeline and overview),
  `validate-review.ts` (form fields), `mappers.ts` (rows to domain types).

### Rules for new code

1. **Client props carry only what the screen shows.** The dashboard receives
   id, name, job title and department (no email) and reviews without their
   feedback text, because the dashboard query does not read it. The employee page
   keeps the profile on the server and gives the client panel the employee id,
   start month, that employee's reviews and the review period. The form receives
   ids, the name for its heading, the month and one review.
2. **Application code never imports `src/test/`.** The invented people and
   reviews in `src/test/fixtures/` are for unit tests, and for checking that
   `supabase/seed.sql` still matches them. ESLint (`no-restricted-imports`) and
   a guard test enforce it. After a build, `npm run check:build-output` must
   pass: it fails if synthetic review text, a seeded email address or anything
   that looks like a key or token is in the files a visitor can receive.
3. **No browser storage and no module-level mutable state** for review data.
   The cache-boundary check only catches module-level maps named like caches,
   so this one is a review rule (a guard test also looks for browser storage).
4. **Every Server Action starts by checking the caller.** A Server Action is a
   public POST endpoint. Read the identity from the session, require the role,
   then look at the input. Call `redirect()` outside any `try` block, and start
   every `catch` with `unstable_rethrow(error)`: a successful action that
   redirects reaches its caller as a rejection with Next.js's redirect error,
   and treating that as a failure shows an error after every save.
5. **Unknown, malformed and hidden are the same answer.** A bad id, an unknown
   employee and an employee the caller may not see all end in `notFound()`.
   Not-found pages stream inside `<Suspense>`, so they return HTTP 200 with a
   not-found body.

### Cache Components keeps left pages mounted

With `cacheComponents: true`, Next.js does not unmount a page you navigate
away from. It keeps it in the DOM, hidden, with its state, and runs its effect
cleanups. Two consequences still shape the review form:

- **Do not use "on mount" to mean "once".** A hidden page is still mounted, and
  it still re-renders when its props change.
- **The form is rebuilt, not patched.** `ReviewForm` gives its body a `key` and
  bumps it in two cases: when the route is hidden (an effect cleanup), so coming
  back never shows an old draft, and when the server's version of the month's
  review changes (a render-time check on the `baseReview` prop, which also runs
  while the route is hidden). It is skipped once the manager has started typing,
  choosing or saving. That keeps a draft safe from a change made elsewhere (the
  form then turns into an edit when the save reports a duplicate, see
  `showFailure`) and means a save never rebuilds the form it came from. Do not
  set state in an effect to react to props: the `react-hooks/set-state-in-effect`
  lint rule rejects it, and the render-time check is React's pattern for it.

A menu or dialog that stays open inside a hidden page keeps the body inert
(`pointer-events: none`). Close menus when an action starts; do not hold them
open while a request runs.

Tests for this feature sit next to the code (`actions`, `queries`, `mappers`,
`review-rules`, `review-history`, `validate-review`, `review-form`,
`employee-reviews-panel`, `team-overview-client`, `sections`, and others), and
`src/lib/security-guards.test.ts` checks the rules above. Three further layers
run against the local Supabase stack:

- `supabase/tests/database/` (pgTAP, `npm run test:db`): grants, RLS, constraints
  and triggers, directly in SQL.
- `tests/integration/` (Vitest, `npm run test:integration`): the same rules as a
  real client sees them over PostgREST and Auth, plus seed-versus-fixture parity.
- `e2e/` (Playwright, `npm run test:e2e`): the production build with real
  sign-in. `review-lifecycle.spec.ts` and `employee-dashboard-states.spec.ts`
  write data or create a temporary login, run one at a time after the read-only
  specs, and clean up after themselves (see "Temporary test logins" in
  `docs/supabase.md`).

### Employee dashboard (`/employee`)

The employee's own view of their reviews: overview cards, a score-history chart,
criterion-level performance and a manager-feedback timeline.

- **Own data only, by construction.** `getMyReviews()` and `getMyEmployee()` take
  no argument. They read who is asking from the session, require the `employee`
  role, and filter on that id. RLS enforces the same rule independently. The page
  and `MyPerformance` read no route or search parameter, and no query that takes
  an employee id is used (`security-guards.test.ts` checks both).
- **Pure view-models.** `performance-history.ts` (month-by-month history,
  criterion statistics, neutral changes) and `score-chart-geometry.ts` (scales
  and gap-aware line segments) have no React and no I/O.
- **Missing months are never zeros.** A month without a review has `null`
  scores, is skipped by every average, breaks the chart line, and is labelled
  "No review" (or "Pending" for the current period) in the chart, the table, the
  criterion strips and the timeline. A change is only shown against the
  *previous calendar month*; across a gap the page says "No comparison: <month>
  has no review." Changes are plain signed numbers: the project defines no score
  bands, so nothing is called good or bad.
- **No chart library.** The chart is server-rendered SVG with `role="img"`, a
  title and description, and a real table of the same data in a `<details>`. On
  narrow screens it scrolls inside its own named, keyboard-focusable region
  instead of shrinking its labels.
- **Generic "Manager feedback" label.** RLS lets an employee read only their own
  `employees` row, so the manager's name is not available and RLS was not widened
  to expose it.
- **Shared timeline.** `ReviewTimeline` takes `audience="manager" | "employee"`.
  The employee variant renders no link or button at all.

## Authorization hierarchy

| Layer | Role |
|---|---|
| Postgres RLS, grants, constraints, triggers | The real security boundary |
| `requireRole()` in server queries and actions, Edge Function verification | Server-side authorization |
| `proxy.ts`, `RoleGuard`, redirects, hidden UI, hard navigation | UX and defence-in-depth only. Never relied on for authorization. |

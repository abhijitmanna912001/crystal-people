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

- No `use cache` or `use cache: private` anywhere in the initial
  implementation. A CI check enforcing this is added later in Phase 0.
- All employee and manager data is read with the user's Supabase JWT, so
  Postgres RLS is evaluated on every request. Nothing RLS-protected, no access
  token, and no user-specific result is ever put in a shared cache.
- `React.cache()` is allowed for per-request deduplication only.

## Authorization hierarchy

| Layer | Role |
|---|---|
| Postgres RLS, grants, constraints, triggers | The real security boundary |
| `requireRole()` in server queries and actions, Edge Function verification | Server-side authorization |
| `proxy.ts`, `RoleGuard`, redirects, hidden UI, hard navigation | UX and defence-in-depth only. Never relied on for authorization. |

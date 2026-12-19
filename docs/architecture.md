# Architecture

Crystal People is a small performance-management app for a team of about 20:
managers write monthly reviews, employees see their own history and trends, and
managers can approve AI-written insights for employees to read.

**Status.** The app runs locally (Docker, a local Supabase stack, synthetic
data) and is deployed as a demo. A hosted Supabase demo project exists with synthetic data. Its `generate-insight`
Edge Function is deployed and ACTIVE (version 1) with `verify_jwt` enabled, and the secret
names `OPENAI_API_KEY` and `OPENAI_MODEL` are configured. An authenticated hosted
invocation and one end-to-end hosted generation succeeded in a manual smoke test on 19
December 2026 (see [deployment.md](deployment.md#hosted-smoke-test-record-19-december-2026)).
A second generation was later run through the live Vercel app, and both insights were
approved by the project owner, so the hosted database now holds two approved synthetic insights
(see [deployment.md](deployment.md#production-ai-workflow-testing)).
The application is deployed on Vercel at https://crystal-people-alpha.vercel.app as a
synthetic-data demo. Automated tests never call real OpenAI.

## At a glance

```
 Browser ──────────────► Next.js 16 on Vercel (App Router, Cache Components)
   cookies only            • proxy.ts refreshes the session, redirects anonymous visitors
   (no keys, no tokens     • Server Components read data AS THE SIGNED-IN USER
    in JavaScript)         • Server Actions: save review, generate / edit / approve / reject insight
                                   │                         │
              user's JWT           │                         │ functions.invoke (as the manager)
                                   ▼                         ▼
                      Supabase Postgres + Auth        Edge Function  generate-insight (Deno)
                      • Row Level Security            • checks caller is a manager
                      • guard triggers                • reads reviews as the manager (RLS)
                      • SQL functions (hash,          • service role ONLY for: start a run,
                        approval, cost limits)           update that run, create the draft
                                   ▲                         │
                                   └─────────────────────────┤
                                                             ▼
                                                  OpenAI Responses API
                                                  (mocked locally; store:false)
```

Three rules shape everything:

1. **The database is the boundary.** Every read in Next.js uses the signed-in user's own
   JWT, so Postgres RLS decides what comes back. Pages and Server Actions check roles
   too, but only as a second layer. The service-role key never enters Next.js, the
   browser, Vercel or CI.
2. **Secrets live in one place each.** The OpenAI key exists only as an Edge Function
   secret. The browser holds only the public Supabase URL and publishable key.
3. **Nothing user-specific is cached in a shared cache.** No `use cache` anywhere
   (enforced by `npm run check:cache-boundaries`). Request-time data sits behind
   `<Suspense>`.

## Components

| Part | Where | Notes |
|---|---|---|
| Web app | `src/` (Next.js 16, React, TypeScript, Tailwind v4) | Routes in `src/app`, one folder per domain in `src/features` (`auth`, `employees`, `reviews`, `analytics`, `insights`). Conventions: [folder-conventions.md](folder-conventions.md) |
| Database | `supabase/migrations`, `supabase/seed.sql` | Postgres with RLS, guard triggers and SQL functions. Synthetic seed: 1 manager, 20 employees, 164 reviews |
| Edge Function | `supabase/functions/generate-insight` | Deno. The only code that talks to OpenAI |
| Shared modules | `supabase/functions/_shared` | Pure TypeScript (schema, validation, evidence, prompt, OpenAI client). Imported by the Edge Function and by Next.js through the `@insight-shared/*` alias |
| Tests and checks | `src`, `supabase/tests`, `tests`, `e2e`, `e2e-ai`, `scripts` | See [testing.md](testing.md) |

### Routes

| Route | Who | What |
|---|---|---|
| `/login` | anyone | Email and password sign-in; optional one-click demo buttons (local demo only) |
| `/manager` | managers | Team overview |
| `/manager/employees/[id]` | managers | One employee: profile, review history, **AI insights panel** |
| `/manager/employees/[id]/review/[month]` | managers | Create or edit one month's review |
| `/employee` | employees | Own score history, criterion performance, feedback timeline, **own approved AI insight** |

## Authentication and role resolution

- **Sign-in:** Supabase Auth, email and password. Public sign-up is off. Sessions live in
  cookies (`@supabase/ssr`).
- **Identity** comes from the session token, verified with `getClaims()` (it checks the
  token's signature; the cookie is never just trusted). `getSession()` is not used on the
  server. Only `proxy.ts` refreshes tokens.
- **Role** comes **only** from `public.employees.role`, looked up by the verified user id
  with the user's own JWT. Nothing in the token or in `user_metadata` / `app_metadata` is
  ever read as a role, so a user editing their metadata, or holding an old token, gains
  nothing. A login with no `employees` row has no role and no access.
- **Layers, outermost first:** `proxy.ts` (redirect anonymous visitors to `/login`) →
  `RoleGuard` in each route group (a manager on `/employee`, or the reverse, is sent to
  their own home) → `requireRole()` in every query → the same check inside every Server
  Action → Postgres RLS and guard triggers. A request that gets past one layer meets the
  next.
- **Server Actions are public POST endpoints.** Each re-reads the session and role, validates
  its input from scratch, and ignores anything the browser says about who is asking.

## Database schema and Row Level Security

All tables are in `public`; helper functions that must not be callable through the API are
in `private`. New tables are not exposed automatically: each migration grants what it needs.

| Table | Holds | Read | Write |
|---|---|---|---|
| `employees` | People, `role` (`manager` or `employee`), `auth_user_id` | A manager: everyone. An employee: their own row | Not through the API |
| `review_settings` | One row: first and last reviewable month | Any signed-in user | Not through the API |
| `performance_reviews` | One review per employee and month: three scores (1 to 5) and feedback (1 to 1,000 characters) | A manager: all. An employee: their own | Managers insert and update; `reviewer_id` is set by a trigger from the session, never by the client; scores and months are constrained |
| `ai_insight_generations` | One row per generation run: status, short error code, tokens, latency, request count, who asked, the model's original output | Managers only | Only through SQL functions (the Edge Function's service role starts a run and updates the one it started) |
| `ai_insights` | The insight text and status, its source hash, stale mark, approval time | A manager: all, but only these columns: id, employee, status, content, counts and months, stale mark, approval time, timestamps. An employee: **only their own, approved, not stale, hash still current** | Managers update `content` and `status` of a draft (guard triggers decide what is legal); nothing is inserted or deleted through the API |

Notes on the insight tables:

- **Column grants hide four columns from everyone:** `created_by`, `approved_by`,
  `generation_id`, `source_review_hash`. Managers get the approver's *name* through
  `get_ai_insight_provenance`, and the cache lookup, currency check and run status through
  small manager-only SECURITY DEFINER functions.
- **Guard triggers** (`private.guard_*`) are the real rules: legal status moves, draft-only
  edits, evidence immutability, approver and time stamped from the session, a finished run
  frozen. They run for every writer; the only exceptions are two narrow system changes the table owner may make (marking an insight stale, marking one superseded).
- **Functions:** `get_review_snapshot` (the reviews and their hash from one read),
  `start_ai_generation` and `create_ai_insight_draft` (service role only),
  `get_ai_generation_status`, `get_ai_insight_currency`, `find_reusable_ai_insight`,
  `get_ai_insight_provenance` (managers only; they return nothing to anyone else).
  Each pins `search_path` to empty and uses qualified names. Grants are explicit: no
  function is callable by `anon` unless it says so.
- **Seed and baseline:** `seed.sql` loads synthetic people and reviews only, never an
  insight. Three people have a login (see [supabase.md](supabase.md)).

Details of the policies and grants are in the migrations (`rls_policies`, `ai_insights_rls`,
`ai_insights_hide_actors`, `ai_insights_hide_internal_columns`, `ai_generation_controls`) and
are tested in `supabase/tests/database` (pgTAP).

## Workflows

**Manager.** Sign in → team overview → open an employee → write or edit a month's review
(`Server Action → insert/update under the manager's JWT → guards`) → on the employee page,
generate an AI insight → read it, open its evidence, edit the wording → approve or reject
with a confirmation. The page shows the cooldown, a run in progress, the day's usage, and
whether the insight is out of date.

**Employee.** Sign in → `/employee`: score history, per-criterion trends, the manager's
feedback timeline, and, below, the AI insight **if** one is approved and current, otherwise
"No insight has been shared with you yet." They never see drafts, rejected or superseded
insights, other people's data, who approved it, or generation records.

The AI part is described step by step in [ai-insights.md](ai-insights.md).

## Rendering and caching

Layouts are synchronous. Anything that reads the session, a role or the database sits in
an async Server Component behind `<Suspense>`, so the static shell prerenders and personal
data streams in at request time. `React.cache()` is used only to deduplicate within one
request. `revalidatePath` is used after writes. Details and the enforcement check:
[folder-conventions.md](folder-conventions.md).

## Where each secret lives

Summarised here; the full table is in [deployment.md](deployment.md#where-each-real-value-lives).

| Value | Lives in | Never in |
|---|---|---|
| Supabase URL and publishable key | `.env.local`, Vercel (public by design) | n/a |
| Supabase secret / service-role key | Supabase's Edge Function runtime (injected) | Next.js, the browser, Vercel, CI, Git, docs |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | Edge Function secrets (`supabase/functions/.env` locally) | Everything else |
| Demo login switch and password | `.env.local` / Vercel, server-only, for synthetic data | Real environments |

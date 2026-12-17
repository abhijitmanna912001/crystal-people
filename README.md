# Crystal People

Lightweight employee performance management for a team of about 20.
Managers submit monthly reviews. Employees see their own history, trends and
manager-approved AI insights.

**Status:** Checkpoint 6 (Supabase integration) and the employee dashboard are built and in review. Working today:

- Supabase Auth sign-in (email and password, plus one-click demo accounts),
  with sessions in cookies and roles taken from the `employees` table.
- A manager dashboard, employee pages and a monthly review form that create
  and edit reviews in Postgres. Row Level Security is the real access
  boundary.
- An employee dashboard at `/employee`: the signed-in employee's own monthly
  score history (chart plus data table), criterion-level performance, and the
  manager's feedback timeline. A month with no review is shown as "No review"
  (or "Pending" for the current period), never as a zero score.
- A local Supabase stack with migrations, pgTAP tests and a synthetic seed
  (1 manager, 20 employees, 164 reviews).

Not built yet: AI insights, and any hosted Supabase project. Nothing in this
repository is linked to a hosted project.

## Stack

Next.js (App Router, Cache Components) · React · TypeScript · Tailwind CSS v4 ·
Supabase (Postgres, Auth, RLS; local stack in Docker) · ESLint · Vitest ·
Playwright. OpenAI arrives in a later phase.

## Run locally

Requires Node.js 24.15.0 or later (Node.js 26 also works) and a container
runtime such as Docker Desktop for the local Supabase stack.

```bash
npm install
npx supabase start                  # local stack, migrations and seed applied
cp .env.example .env.local          # then fill in the values below
npm run dev                         # http://localhost:3000
```

Fill `.env.local` with the public values printed by `npx supabase status`
(`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). To
show the one-click demo buttons also set `DEMO_LOGIN_ENABLED=true` and
`DEMO_PASSWORD=crystal-demo-2026`. The demo logins are listed in
[docs/supabase.md](docs/supabase.md).

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm run check` | Lint and typecheck |
| `npm test` | Unit and component tests (Vitest, no database needed) |
| `npm run test:db` | pgTAP database tests (needs the local stack) |
| `npm run test:integration` | API and auth tests against the local stack (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright) against a production build and the local stack |
| `npm run test:scripts` | Tests for the helper scripts (cache-boundary, build-output, Supabase env, type generation) |
| `npm run check:cache-boundaries` | Fail on caching the architecture does not approve |
| `npm run check:build-output` | Scan the production build for secrets and server-only code |
| `npm run check:db-types` | Fail if `src/types/database.ts` is out of date (never writes it) |
| `npm run db:types` | Regenerate `src/types/database.ts` (atomic: a failed run leaves the file alone) |
| `npm run db:reset` | Rebuild the local database from migrations and `seed.sql` |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and
on every pull request that targets `main`. A new push to a pull request
cancels that pull request's older run. The workflow reads the repository only,
uses no secrets, and runs on Ubuntu 24.04 with the latest Node.js 24.

It runs these steps in order, and stops at the first failure:

1. `npm ci`
2. `npm run lint`
3. `npm run typecheck`
4. `npm test`
5. `npm run test:scripts`
6. `npm run check:cache-boundaries`
7. `npx supabase start -x ...` (database, auth and API only; applies migrations
   and the seed), then export the public URL and publishable key
8. `npm run test:db`
9. `npm run check:db-types`
10. `npm run test:integration`
11. `npm run build` (the only production build in the workflow)
12. `npm run check:build-output`
13. Install Playwright Chromium, then `npm run test:e2e` against that build

**Inspecting a failed run:** open the repository's **Actions** tab, choose the
run, and open the failing step to read its log. If the end-to-end step failed,
download the `playwright-report` artifact from the bottom of the run page
(kept for 7 days). Unzip it, then run `npx playwright show-report <folder>` or
open `index.html`. Traces for retried tests are in `test-results/`, and
`npx playwright show-trace <trace.zip>` opens them. When any step fails, the
last step prints the state and recent logs of the local Supabase containers.

**Running the same checks locally** (Docker running):

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:scripts && npm run check:cache-boundaries
npx supabase start                           # or: npm run db:reset on a running stack
set -a; eval "$(node scripts/local-supabase.mjs)"; set +a   # public URL and key only
npm run test:db && npm run check:db-types && npm run test:integration
npm run build && npm run check:build-output
E2E_USE_EXISTING_BUILD=1 npm run test:e2e    # reuse the build above, as CI does
```

`npm run test:e2e` on its own also works locally: it builds the app first. It
needs the local stack to be running with the seed loaded, and it stops with a
clear message if the 164 seeded reviews are missing (run `npm run db:reset`).
`E2E_USE_EXISTING_BUILD=1` is only for reusing a build you already made, and
fails with a clear message if there is none. Install the browser once with
`npx playwright install chromium`.

**Test data and rate limits.** The integration and end-to-end tests only run
against a local (loopback) Supabase URL, and they restore the seeded review
baseline before and after they write. The local Auth service allows 30
password sign-ins per 5 minutes per IP, so the tests sign in once per account
and reuse the session. A full run uses about 25 sign-ins. If you re-run
everything repeatedly, wait a few minutes between runs.

## Supabase (local)

The Supabase CLI is a pinned dev dependency. Run it with `npx supabase`.
Starting the local stack needs a container runtime (Docker Desktop, OrbStack
and similar). Checking the config does not.

```bash
npx supabase config validate   # offline, no Docker needed
npx supabase start             # local stack in Docker, migrations and seed applied
npx supabase status            # local URL and keys
npm run db:reset               # rebuild the database from migrations and seed
npx supabase stop
```

Schema lives in `supabase/migrations/`, synthetic data in `supabase/seed.sql`
and database tests in `supabase/tests/database/`. Nothing is linked to a hosted
Supabase project, and no command in this repository pushes or deploys to one.
Details, conventions and the JWT findings: [docs/supabase.md](docs/supabase.md).

## Environment

Copy `.env.example` to `.env.local`. Never commit real values. Only the two
`NEXT_PUBLIC_` Supabase values reach the browser. The service-role (secret) key
never enters this app, and the OpenAI key lives only in Supabase Edge Function
secrets.

## Docs

- [Folder and rendering conventions](docs/folder-conventions.md)
- [Supabase setup, conventions, testing and environment variables](docs/supabase.md)

# Crystal People

Lightweight employee performance management for a team of about 20.
Managers submit monthly reviews. Employees see their own history, trends and
manager-approved AI insights.

**Status:** built and tested **locally**. A hosted Supabase demo project
(`crystal-people-demo`) holds the migrations and synthetic data, and the `generate-insight`
Edge Function is deployed there (ACTIVE, `verify_jwt` enabled, secret names `OPENAI_API_KEY`
and `OPENAI_MODEL` configured). On 19 December 2026 one live hosted generation succeeded
from the local app against that project (synthetic data, draft left unapproved; see the
[smoke-test record](docs/deployment.md#hosted-smoke-test-record-19-december-2026)). All
automated tests still use a **mock** of OpenAI, there is no Vercel deployment, and the
demo is not ready for real employee data. Working today:
- Supabase Auth sign-in (email and password, plus one-click demo accounts),
  with sessions in cookies and roles taken from the `employees` table.
- A manager dashboard, employee pages and a monthly review form that create
  and edit reviews in Postgres. Row Level Security is the real access
  boundary.
- An employee dashboard at `/employee`: the signed-in employee's own monthly
  score history (chart plus data table), criterion-level performance, and the
  manager's feedback timeline. A month with no review is shown as "No review"
  (or "Pending" for the current period), never as a zero score.
- **AI Performance Insights.** A manager can have an AI draft an insight from an
  employee's latest 12 reviews, check every claim against its evidence, edit the
  wording, and approve or reject it. An employee sees only their own **approved,
  current** insight; if a review changes, it disappears until a new one is
  approved. Cost controls: reuse for unchanged reviews, a 60 s cooldown, 30 runs
  per manager per day. See [docs/ai-insights.md](docs/ai-insights.md).
- A local Supabase stack with migrations, pgTAP tests and a synthetic seed
  (1 manager, 20 employees, 164 reviews).

> **Data notice.** When a manager generates an insight, that employee's monthly
> review **feedback and scores are sent to OpenAI** (never their name, email or
> id, but free-text feedback is sent as written). Requests use `store: false`,
> which is not a guarantee of zero retention. The AI never assigns or changes a
> score, and nothing it writes reaches an employee until a manager approves it.
> Read [docs/ai-data-disclosure.md](docs/ai-data-disclosure.md) before using real data.

## Stack
Next.js (App Router, Cache Components) · React · TypeScript · Tailwind CSS v4 ·
Supabase (Postgres, Auth, RLS, Edge Functions; local stack in Docker) · OpenAI
Responses API with Structured Outputs (mocked locally) · ESLint · Vitest · pgTAP ·
Playwright.
## Run locally

Requires Node.js 24.15.0 or later within Node.js 24 (below 25) and a container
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

To try AI insights locally **without any real key**: copy
`supabase/functions/.env.example` to `supabase/functions/.env` (placeholders pointing at
a local mock), run `npm run functions:serve`, and start the mocked OpenAI described in
[supabase/functions/README.md](supabase/functions/README.md). `npm run test:e2e:ai`
starts the mock itself. The Generate button does not work without them.
## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm run check` | Lint and typecheck |
| `npm test` | Unit and component tests (Vitest, no database needed) |
| `npm run test:db` | pgTAP database tests (needs the local stack) |
| `npm run test:integration` | API, auth and concurrency tests against the local stack (Vitest). Includes the two-connection database tests |
| `npm run test:e2e` | End-to-end tests (Playwright) against a production build and the local stack |
| `npm run functions:serve` | Serve the `generate-insight` Edge Function locally (needs Docker; keep it running for the next two) |
| `npm run test:functions` | The Edge Function in the real edge runtime with a mocked OpenAI. **Local only, not in CI** |
| `npm run test:e2e:ai` | The AI feature end to end in a real browser, mocked OpenAI. **Local only, not in CI** |
| `npm run test:scripts` | Tests for the helper scripts (cache-boundary, build-output, secret check, Supabase env, type generation) |
| `npm run check:cache-boundaries` | Fail on caching the architecture does not approve |
| `npm run check:build-output` | Scan the production build for secrets and server-only code |
| `npm run check:secrets` | Fail if a credential, private key, environment file, real-looking email or generated insight is committed, or an `.env.example` holds a value |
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
4. `npm test` (Vitest, including the Edge Function's pure modules and handler)
5. `npm run test:scripts`
6. `npm run check:cache-boundaries`
7. `npm run check:secrets`
8. `npx supabase start -x ...` (database, auth and API only; applies migrations
   and the seed), then export the public URL and publishable key
9. `npm run test:db` (pgTAP)
10. `npm run check:db-types`
11. `npm run test:integration` (includes the two-connection concurrency tests)
12. `npm run build` (the only production build in the workflow)
13. `npm run check:build-output`
14. Install Playwright Chromium, then `npm run test:e2e` against that build

**Not in CI, on purpose:** `npm run test:functions` and `npm run test:e2e:ai`. They
need the Edge Function runtime, a served function and a local OpenAI mock, which
the workflow does not start. They are run locally; see [docs/testing.md](docs/testing.md)
for the full table of suites. The latest verified run (pull request #1, commit
`af38593`) succeeded on GitHub (details in [docs/testing.md](docs/testing.md)). It exercised only
the local Supabase stack and mocks, not a hosted project, OpenAI or Vercel.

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
npm run test:scripts && npm run check:cache-boundaries && npm run check:secrets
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
and reuse the session. A full run of the CI suite uses about 25 sign-ins, and the AI browser suite about a dozen more. If you re-run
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
and database tests in `supabase/tests/database/`. A hosted demo project exists, but the
repository's tooling, tests and CI never link, push or deploy to it (see [docs/deployment.md](docs/deployment.md#current-status)).
Details, conventions and the JWT findings: [docs/supabase.md](docs/supabase.md).

## Environment
Copy `.env.example` to `.env.local`. Never commit real values (`npm run check:secrets`
fails if one is committed). Only the two `NEXT_PUBLIC_` Supabase values reach the
browser. The service-role (secret) key never enters this app, and the OpenAI key
lives only in Supabase Edge Function secrets (locally `supabase/functions/.env`,
copied from `supabase/functions/.env.example`, placeholders only). Where each real
value is configured is in [docs/deployment.md](docs/deployment.md).

## Docs
- [Architecture](docs/architecture.md): components, authentication and roles, schema and RLS, workflows
- [AI Performance Insights](docs/ai-insights.md): the generation lifecycle, hashing and staleness, evidence, editing and approval, cost controls, OpenAI integration, errors and logging
- [AI data disclosure](docs/ai-data-disclosure.md): what is sent to OpenAI, what is excluded, and what `store: false` does and does not mean
- [Testing](docs/testing.md): every suite, what it needs, what CI runs and what it does not
- [Deployment prerequisites](docs/deployment.md): hosted Supabase and Vercel, and where each real credential will live (the hosted database exists with synthetic data, the Edge Function is deployed with JWT verification on, and one hosted generation succeeded on 19 December 2026; Vercel is not deployed and governance approvals are outstanding)
- [Submission notes](docs/submission.md): one-page architecture, AI provider choice, workflow, known limitations, setup
- [Folder and rendering conventions](docs/folder-conventions.md)
- [Supabase setup, conventions, testing and environment variables](docs/supabase.md)
- [Edge Function](supabase/functions/README.md) and its [shared modules](supabase/functions/_shared/README.md)
- [AI browser suite](e2e-ai/README.md)

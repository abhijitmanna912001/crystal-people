# Supabase

The app uses a **local** Supabase stack: Postgres with Row Level Security,
Supabase Auth, an Edge Function (`generate-insight`) and a synthetic seed. A hosted demo
project (`crystal-people-demo`) now exists with the migrations applied and synthetic data
loaded. The `generate-insight` Edge Function is deployed there (ACTIVE, `verify_jwt`
enabled), but no authenticated invocation or OpenAI generation has been verified. Nothing in
this repository's tooling, tests or CI pushes, links or deploys to it. For what
the schema, policies and function do, see [architecture.md](architecture.md) and
[ai-insights.md](ai-insights.md); for what hosting needs, [deployment.md](deployment.md).

## Local development vs hosted Supabase

| | Local stack | Hosted project |
|---|---|---|
| Where it runs | Docker containers on your machine, started by the CLI | Supabase's platform |
| Created with | `npx supabase start` | The Supabase dashboard (`crystal-people-demo` exists) |
| Keys | Printed by `supabase start`, unrelated to any hosted key | Dashboard, Settings, API Keys |
| Data | Disposable. `supabase db reset` rebuilds it from migrations and `seed.sql` | `crystal-people-demo` holds synthetic data only. Treat any hosted project as real: never reset or seed carelessly |
| Changed by | Anything you run locally | Only an explicit `link` and `push` or `deploy`, which this repository never runs |

A local key never grants access to hosted data. The working copy of this repository
may be linked by its owner to `crystal-people-demo`. That link is a local, git-ignored
`supabase/.temp` file on one machine. It is not committed or shared, so a fresh clone and CI
are not linked. The tooling, tests and CI never link or push.

## Required tooling

- **Node.js 24.15.0 or later, below 25**, and npm (see the README).
- **The Supabase CLI**, installed as an exact-pinned dev dependency
  (`supabase` in `package.json`). Use it through `npx supabase <command>`.
  It is pinned so everyone, and CI, run the same version. It installs only the
  binary for your platform and has no install script.
- **A container runtime** for the local stack: Docker Desktop, or OrbStack
  (recommended by Supabase for macOS), Rancher Desktop, Podman or colima.
  Docker is **not** needed for `npx supabase config validate`.

Optional, to stop the CLI sending usage data and checking for updates:

```bash
npx supabase telemetry disable        # or set DO_NOT_TRACK=1
export SUPABASE_NO_UPDATE_NOTIFIER=1  # stops the update check
```

## Setup

```bash
npm ci
npx supabase config validate   # checks supabase/config.toml, works without Docker
# Start your container runtime, then:
npx supabase start             # first run pulls several GB of images
npx supabase status            # prints local URL and keys
npx supabase stop              # keeps your local data
```

The CLI prints local URLs and keys. Default local ports are 54321 (API),
54322 (Postgres), 54323 (Studio) and 54324 (email test inbox). The Next.js
app uses 3000, the existing Playwright suite 3100 and the AI browser suite 3101, and the mocked OpenAI listens on 54399 (its control port on 54398), so there is no clash.

## Files

| Path | Purpose |
|---|---|
| `supabase/config.toml` | Local stack settings. Validate with `npx supabase config validate`. |
| `supabase/migrations/` | Schema changes, one SQL file per change: core schema, private helpers, review guards, RLS policies, then the AI insight tables, hashing and staleness, guards, draft creation, RLS, hidden columns, and generation controls. |
| `supabase/tests/database/` | pgTAP tests for grants, RLS, constraints, triggers and the insight rules (`npm run test:db`). |
| `supabase/seed.sql` | Local synthetic seed data and three demo logins (see "Local demo data and accounts"). |
| `supabase/functions/` | The `generate-insight` Edge Function and the shared insight modules. See `supabase/functions/README.md`. |
| `supabase/.gitignore` | Keeps CLI state, env files and signing keys out of Git. |

The CLI creates `config.jsonc` by default since version 3.4. This project uses
`config.toml` (converted with `supabase config convert --to toml`), which the
CLI and Supabase Branching still fully support. If both a JSON and a TOML file
exist, the JSON one wins, so keep only one.

One deliberate change from the generated defaults: `studio.openai_api_key` is
commented out. The default reads `OPENAI_API_KEY` from your shell and passes it
into a local container, but this project keeps that key out of every
environment except Edge Function secrets.

## Migration and seed conventions

- **Never edit a migration that has been committed.** Add a new one.
- Create one with `npx supabase migration new <short_snake_case_name>`. The file
  is named `<timestamp>_<name>.sql` and goes in `supabase/migrations/`.
- Migrations hold schema, constraints, functions, triggers and RLS. `seed.sql`
  holds data only, and only synthetic data. It runs after migrations on the
  first `supabase start` and on every `supabase db reset`.
- Test locally with `npx supabase db reset` before anything else sees a change.
- **Never run** `db push`, `migration up` against a remote, `link`,
  `login`, `functions deploy` and `secrets set`. Each of them changes or
  authenticates against a hosted project.

## Local demo data and accounts

`npx supabase db reset` loads `supabase/seed.sql`, which holds **synthetic data
only**: the review window (January to December 2026), one manager, 20
employees and 164 monthly reviews. It is the same data as
`src/test/fixtures/employees.ts` and `src/test/fixtures/reviews.ts`, with
fixed UUIDs so tests can refer to the same rows every time (the formats are
listed at the top of the seed file).

Three people have a login. All use the same **public, local-only demo
password**, `crystal-demo-2026`. It protects nothing: it only exists on your own
machine, next to synthetic data.

| Email | Role | Employee |
|---|---|---|
| `marcus.hale@example.com` | manager | Marcus Hale |
| `amara.okafor@example.com` | employee | `emp-001` |
| `bastian.lindqvist@example.com` | employee | `emp-002` (second employee, for isolation tests) |

The other 18 employees have no login on purpose. Their roles come from
`employees.role`, never from token or user metadata.

**Never run this seed against a hosted project.** `supabase db push` does not
run `seed.sql`, and the seed refuses to run if `auth.users` already holds any
account that is not an `@example.com` address. Hosted demo accounts are a
separate, manual task that needs explicit approval. The hosted demo project now holds
three accounts and synthetic data; see [deployment.md](deployment.md#hosted-demo-data).

## Environment variables

The rule: **each secret lives in exactly one place**, and the service-role
(secret) key never enters Next.js, the browser or Vercel.

| Variable | Where | Public? | Used by |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `.env.local`, Vercel | Yes, shipped to the browser | Next.js server and browser clients |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.local`, Vercel | Yes, designed to be public. RLS is what protects data. | Next.js |
| `DEMO_LOGIN_ENABLED`, `DEMO_PASSWORD` | `.env.local`, Vercel (server-only) | No `NEXT_PUBLIC_` prefix. A public demo credential for synthetic data. | The one-click demo buttons (server actions only) |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL` | **Supabase function secrets only** (`supabase/functions/.env` locally, placeholders only) | No | The `generate-insight` Edge Function. See [deployment.md](deployment.md#where-each-real-value-lives) |
| Supabase URL and keys inside a function | Provided by the Edge Function runtime | No | Only where the function needs them |

Rules:

- The service-role / secret key (`sb_secret_...`, or the legacy `service_role`)
  is **never** in Next.js env files, Vercel, the browser, CI or documentation.
- Edge Functions get their Supabase URL and keys from the runtime itself, so
  they are never copied into `.env` files. Supabase documents a
  `@supabase/server` helper for this and is deprecating the legacy `anon` and
  `service_role` keys in early 2027, so new code uses publishable and secret
  keys. The function reads the injected variables in either form (the new
  key dictionaries, or the legacy single keys) and calls PostgREST and Auth over
  plain HTTP; whether a hosted runtime injects them as expected is not verified.
- Local-only values go in `.env.local` (git-ignored). `.env.example` lists names
  only. `supabase/functions/.env*` and `supabase/signing_keys*.json` are
  git-ignored too.
- Put API keys in the `apikey` header and user tokens in `Authorization`.
  Never send a publishable or secret key as a bearer token.
- Real values are never committed, pasted into docs, or put in CI. The GitHub
  workflow uses no secrets.

## Authentication and JWTs

Findings from the official Supabase docs, and how this app applies them.

- **Signing keys.** Supabase has a legacy shared "JWT secret" (HS256, no longer
  recommended) and the newer **JWT Signing Keys** system. The docs recommend an
  asymmetric key (ES256 preferred, or RS256) and call shared-secret HS256 "not
  recommended for production". Public keys are published at
  `<project-url>/auth/v1/.well-known/jwks.json`.
- **Why it matters to us.** `supabase.auth.getClaims()` verifies an asymmetric
  token **locally** against the cached JWKS, with no call to the Auth server.
  With the legacy HS256 secret it falls back to an Auth server round trip, the
  same cost as `getUser()`. Both are secure. Asymmetric keys are faster and
  allow zero-downtime rotation.
- **Our approach is unchanged:** the Next.js proxy and server code verify the
  session with `getClaims()` and never trust `getSession()` on the server. The
  database role still comes from the `employees` table, not from the token.
  RLS remains the real boundary.
- **Next.js integration.** `@supabase/ssr` keeps the session in cookies. The
  proxy is the only place that refreshes tokens, then server components read
  the already-refreshed cookies. The Supabase docs note that refreshing in two
  places can sign users out at random, so we follow that rule.
- **Edge Functions.** The platform `verify_jwt` check accepts both legacy HS256
  tokens and asymmetric signing keys, so key rotation does not force
  `verify_jwt = false`. The function still checks the caller's identity and
  manager role itself (it asks the Auth server and reads `employees` as the caller). `getClaims()` is meant for tokens issued by
  Supabase Auth only.
- **Local development needs no signing-key setup.** The hosted demo project uses an
  asymmetric (ES256) signing key (see below).

Local `config.toml` settings that differ from the CLI defaults: public sign-up
is off (`auth.enable_signup = false`), `auth.minimum_password_length = 8`, and
new tables are not exposed to the API automatically
(`auto_expose_new_tables = false`; each migration grants what it needs).
`auth.site_url` and the redirect URLs point at port 3000 and need no email
flows for password sign-in.

## Hosted project: checked and still open
Checked read-only on `crystal-people-demo`: it signs with an asymmetric ES256 key;
publishable and secret keys exist and the legacy `anon` and `service_role` keys are still
enabled; public sign-ups are off; the region is Mumbai; the `generate-insight` function is
deployed (ACTIVE, version 1) with `verify_jwt` enabled; the function secret names
`OPENAI_API_KEY` and `OPENAI_MODEL` are configured (values are never recorded here).
Verified on 19 December 2026: a manager signed in through the local app against this
project, one hosted generation succeeded, and the employee account saw no insight before it was
approved (see [deployment.md](deployment.md#hosted-smoke-test-record-19-december-2026)). The
owner later ran a second generation and approved both insights through the live Vercel app
(see [deployment.md](deployment.md#production-ai-workflow-testing)). These are manual checks,
not an exhaustive RLS or authorization review.

Still open: that `getClaims()` verifies locally against that project, and the Auth site
and redirect URLs (still `localhost`).

No signing key is changed automatically, and none will be without an explicit
decision, because rotation affects every signed-in user.

## Testing against the local stack
Every layer below runs only against a loopback Supabase URL and refuses
anything else. The full list of suites, which run in CI and which do not, is in
[testing.md](testing.md). None of them needs a real secret: the helpers read only the public
URL and publishable key (`node scripts/local-supabase.mjs`), with one deliberate
exception: the AI browser suite reads the local stack's own service keys from
`npx supabase status` (throwaway values that exist only on your machine) so it
can prove they appear nowhere in what the browser or the logs receive. And privileged
setup (restoring the seed baseline, creating a login with no employee record)
runs as the local `postgres` user through `docker exec` into the local database
container.

| Layer | Command | What it proves |
|---|---|---|
| pgTAP | `npm run test:db` | Grants, RLS, constraints, guard triggers, in SQL |
| Integration | `npm run test:integration` | Anonymous, employee and manager access over PostgREST; review create, edit, validation, duplicate and immutability rules; Auth behaviour; seed matches `src/test/fixtures`; forged `user_metadata.role` grants nothing |
| End-to-end | `npm run test:e2e` | Real sign-in and sign-out, route isolation (signed out, employee, other employee, manager, login without employee record), the review lifecycle, two managers at once, forged Server Action requests, and the insight panels (no function needed) |
| Edge Function runtime (local only) | `npm run test:functions` | The real function in the edge runtime with a mocked OpenAI (needs `npm run functions:serve`) |
| AI browser suite (local only) | `npm run test:e2e:ai` | The whole AI feature in a real browser (needs the function served and a build) |
| Type drift | `npm run check:db-types` | `src/types/database.ts` matches the migrations. It generates into memory, validates, and compares. It never writes the committed file. Indentation and line breaks do not count: the CLI formats its output only when a formatter is available, so the same schema can come out laid out differently. Every character of every name and string still counts. |

`npm run db:types` regenerates the types the same careful way: the output is
validated and written to a temporary file that replaces the committed file only
on success, so a failed generation cannot truncate it.

Tests that write reviews restore the baseline (delete every review whose id is
not a seeded `d0000000-...` id) before and after they run. Seed rows are never
edited: tests create their own reviews and edit those. If a run is interrupted
and leaves odd data behind, `npm run db:reset` restores everything.

The local Auth service allows 30 password sign-ins per 5 minutes per IP
(`[auth.rate_limit] sign_in_sign_ups`). The suites share sessions instead of
signing in per test, and the limit is deliberately left at its default.

### Temporary test logins
Some end-to-end tests need a login the seed does not have: one with no employee
record, or one that can be pointed at an employee with a gap in their history.
`e2e/support/db.ts` creates them with fixed ids and `@example.com` addresses and
removes them again:

- `employee-dashboard-states.spec.ts` creates ONE login and sets
  `employees.auth_user_id` to it for the employee under test, one test at a
  time. The server resolves the employee from `auth_user_id` on every request,
  so the same signed-in session becomes a different person (one sign-in in total).
- Cleanup does not depend on the tests passing: each spec removes its own login
  and link in `afterAll`, which runs after a failure; Playwright's global setup
  removes leftovers from a crashed run before the suite starts; and the global
  teardown removes them again and then **fails the run** unless the logins are
  exactly the three seeded ones, exactly three employees have a login, and the
  164 seeded reviews are present.
- Seeded users, employees and reviews are never edited. Reviews a test inserts
  use random ids, so "delete every review whose id is not a seeded id" restores
  the baseline.

# Deployment status and prerequisites

This page separates three different things that are easy to confuse:

1. **Hosted database readiness**: the hosted Supabase project, its schema and its
   synthetic demo data.
2. **Edge Function deployment readiness**: whether `generate-insight` is deployed and can
   call OpenAI.
3. **Production readiness**: whether the application may be used with real people's data.

The first has been done, with synthetic data only. The second is partly done: the function
is deployed with JWT verification on, its two secrets are configured, and one live hosted
generation succeeded in a smoke test on 19 December 2026 (see the
[record](#hosted-smoke-test-record-19-december-2026)). The live Vercel application was
later used to run a second generation and to approve both insights (see
[Production AI workflow testing](#production-ai-workflow-testing)). The third has not been done.

The web application itself is live on Vercel (see [Vercel](#vercel)). That makes the demo
publicly reachable. It does not make the application ready for real employee data.

## Current status

State verified read-only against the hosted project (no hosted change was made to check
it). It can change; re-check before relying on it.

| Item | Status |
|---|---|
| Hosted Supabase project | **Exists:** `crystal-people-demo`, ref `mwttntymcrrfbktgjglb`, region South Asia (Mumbai). The owner's local working copy was linked to it; that link is a git-ignored local file, not part of the repository. |
| Migrations | **All 13 applied.** The local and remote migration lists match. |
| Synthetic seed data | **Present:** 1 `review_settings` row, 21 employees and 164 reviews. |
| Demo Auth accounts | **Three exist** and are linked to employee rows. All use `@example.com` addresses. |
| AI data | **Current: two generation records and two AI insights, both `approved`** (synthetic data only). History: the first read-only check found none; the 19 December 2026 smoke test then created one generation and one draft insight (unapproved at that time); the project owner later ran a second generation and approved both insights while testing the production Vercel URL (see [Production AI workflow testing](#production-ai-workflow-testing)). |
| Auth | Public sign-ups are off. The project uses an asymmetric (ES256) JWT signing key. Legacy `anon` and `service_role` API keys are still enabled alongside the publishable and secret keys. |
| Auth URLs | **Not set for a real domain:** the site URL is still `http://localhost:3000` and there are no extra redirect URLs. |
| `generate-insight` Edge Function | **Deployed and ACTIVE** (version 1) at `https://mwttntymcrrfbktgjglb.supabase.co/functions/v1/generate-insight`. **`verify_jwt` is enabled.** At least two authenticated invocations have succeeded: the 19 December 2026 smoke test and a later generation run through the production Vercel app. |
| Edge Function secrets | **Two names are configured:** `OPENAI_API_KEY` and `OPENAI_MODEL`. Values are never recorded in this repository. The configured model is `gpt-6-luna`; the provider accepted it in the successful hosted runs (the 19 December 2026 smoke test and a later production-app generation). |
| OpenAI | **Two successful hosted generations** (the 19 December 2026 smoke test and a later one run through the production app). Detailed metadata is recorded only for the first. Cost, reliability across runs and output quality are not assessed. The OpenAI spend limit and data terms are not confirmed or reviewed here. |
| Vercel | **Production deployment is live.** Project `crystal-people`, production URL `https://crystal-people-alpha.vercel.app`, production branch `main`, framework Next.js, Node.js 24.x. The Vercel settings and environment variables were not inspected or changed for this documentation update. The 19 December 2026 smoke test below predates this deployment and ran from a local app. Later AI testing used this Vercel deployment (see [Production AI workflow testing](#production-ai-workflow-testing)). |
| Production readiness | **Not ready.** Nothing in this repository approves the use of real employee data, and no employee consent or organizational approval is claimed anywhere. |

What this means: the hosted **database** is ready for a synthetic-data demo. The hosted
**Edge Function** is deployed, active and set to verify JWTs, with its secret names
configured. The hosted **AI feature** passed an end-to-end smoke test (below), run from a
local app before the Vercel deployment, and was later exercised through the live Vercel app
(generation and approval of synthetic insights). The web app is live on Vercel as a
synthetic-data demo. It is **not ready for real employee data** and must not be used with it.

## Hosted smoke test record (19 December 2026)

**Historical record.** This section describes the first generation and the draft's state at
that time. The draft was later approved, so it is no longer unapproved. For the current
hosted state, see [Current status](#current-status) and
[Production AI workflow testing](#production-ai-workflow-testing).

One manual smoke test against `crystal-people-demo`, using synthetic data only. The four
parts below are separate kinds of evidence.

**Local automated coverage (unchanged).** All automated suites use the local stack and a
mocked OpenAI. They did not take part in this test.

**Hosted deployment verification.**
- The `generate-insight` function was deployed and active, with gateway JWT verification enabled.
- A manager signed in through the local application configured for the hosted project.

**The one live OpenAI generation.** The manager started one generation for Amara Okafor
(synthetic) from the latest 12 synthetic monthly reviews, January to December 2026. Model
`gpt-6-luna`. The generation record reported:

| Field | Value |
|---|---|
| Status | `succeeded` |
| Error code | `NULL` |
| Input tokens | 1,868 |
| Output tokens | 1,264 |
| Latency | 8,915 ms |
| Provider requests | 1 |
| Prompt version | `insight-prompt-v1` |
| Schema version | `insight-v1` |

A draft insight was saved and, at the time of the smoke test, was unapproved (`approved_by`
and `approved_at` were `NULL`). The manager UI showed the draft and its evidence references.
**Later change:** this insight was subsequently approved by the project owner during
production URL testing (see [Production AI workflow testing](#production-ai-workflow-testing)).
The metadata above is the original generation record and remains accurate.

**Employee-side visibility.** The employee account signed in separately and saw "No insight
has been shared with you yet." So, before approval, the tested employee path did not expose
the draft.

**Not verified by this test:**
- All RLS policies and authorization scenarios (one employee path was checked).
- Vercel deployment (it did not exist yet; later production testing is described separately), `maxDuration` behavior, and Auth site and redirect URLs.
- Output quality, cost and reliability across repeated runs (one run only).
- Employee notice, consent, organizational approval, DPA acceptance, and MAM/ZDR approval.
- Approval of real employee data. The project remains synthetic-demo only and is **not
  production-ready**.

| Completed deployment and security checks | Outstanding runtime checks (unverified) |
|---|---|
| Function deployed and active, `verify_jwt` enabled | Vercel deployment and actual `maxDuration` behavior |
| Secret names `OPENAI_API_KEY` and `OPENAI_MODEL` configured | Output quality, cost and reliability over repeated runs |
| Smoke-test generation succeeded (19 December 2026), later production-app generation and approvals | Exhaustive RLS and authorization testing |
| Before approval, employee did not see the draft (one path, 19 December 2026) | Notice, consent, organizational approval, DPA, MAM/ZDR |
| Sign-ups off; RLS enabled on every `public` table | |

The commands that change a hosted project (`supabase link`, `login`, `db push`,
`functions deploy`, `secrets set`, `config push`) are **never run by this repository's
tooling, tests or CI**. They are manual steps for the project owner, each needing explicit
approval. The sections below describe what was done, what is still open, and where each
real value goes. They are a checklist; the AI testing that was done is recorded in the
smoke test record above and in
[Production AI workflow testing](#production-ai-workflow-testing).
The function deployment and secret configuration were performed through manually approved
Supabase CLI operations, outside this repository's tooling.

## Production AI workflow testing

After the 19 December 2026 smoke test, the project owner used the live Vercel application
(`https://crystal-people-alpha.vercel.app`) against the hosted `crystal-people-demo` project to
test the AI generation and approval workflow, with synthetic data only. The owner confirmed
that these actions were intentional.

| | Initial smoke test (19 December 2026) | Subsequent production testing |
|---|---|---|
| Where it ran | A local app configured for the hosted project | The live Vercel application |
| Generations | One | A second generation |
| Insight state afterwards | One draft, unapproved. Employee-side visibility was checked before approval | Both insights approved by the owner |
| Metadata recorded here | Yes (table above) | No. Only the fact of the generation and the approvals is recorded |

**Current hosted state:** two generation records and two AI insights, both with status
`approved`. They are synthetic. The original draft from the smoke test is therefore no longer
unapproved.

**What this verified:** the AI generate-and-approve workflow worked end to end through the
production Vercel application, for the actions the owner performed.

**What this did not verify.** No claim is made that production testing was exhaustive. In
particular, this record does not establish:
- every authentication or authorization scenario, or every RLS policy;
- Vercel `maxDuration` behavior or Edge Function timeout behavior under slow or hung requests;
- failure paths (provider errors, invalid output, abandoned runs, concurrent runs);
- what the employee saw after approval, or any other employee-side path beyond the pre-approval
  check on 19 December 2026;
- output quality, cost, or reliability over repeated runs.

The limitations on real employee data are unchanged. The application is a synthetic-data demo
and is **not ready for real employee data**.

## Service-role privilege verification

Two kinds of evidence are kept apart here.

**Migration history.** The migration
`20261221090000_revoke_service_role_table_maintenance_privileges.sql` exists in the repository
and is recorded as applied in the hosted migration history.

**Hosted catalog check (read-only).** A read-only audit of the hosted PostgreSQL catalog found:
- `service_role` has no privileges on `public.employees`, `public.performance_reviews` or
  `public.review_settings`.
- `public.ai_insight_generations` grants `service_role` only narrowly scoped privileges.
- The AI-related RPC functions have restricted execution privileges.

**Caveats.** The migration is not a blanket restriction over every table or function.
- Default privileges (default ACLs) still grant maintenance-related privileges to `service_role`
  on future tables created under those defaults. A new table needs its own explicit revoke.
- `public.rls_auto_enable()` has an ACL that was not fully assessed (see
  [below](#publicrls_auto_enable)).
- Only the tables and functions listed above were examined. Other objects were not audited here.

## Where each real value lives

| Value | Where it is configured | Visible to the browser? | Never put it in |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel: **Project Settings → Environment Variables** (Production and Preview). Locally: `.env.local` | Yes, by design | n/a |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Same. Hosted value from the Supabase dashboard (**Settings → API Keys**, or the **Connect** dialog) | Yes, by design. RLS is what protects data | n/a |
| `DEMO_LOGIN_ENABLED`, `DEMO_PASSWORD` | Vercel, **only if** a public demo with synthetic data is wanted. Leave `DEMO_LOGIN_ENABLED` unset or `false` for anything with real people | No (server-only) | A real environment |
| **`OPENAI_API_KEY`** | **Supabase project → Edge Functions → Secrets** (dashboard), or the owner running `npx supabase secrets set OPENAI_API_KEY=… --project-ref <ref>` once. Locally: `supabase/functions/.env` (git-ignored) | No | `.env.local`, Vercel, GitHub Actions, Git, chat, documentation |
| **`OPENAI_MODEL`** | Same place, same command | No | Same |
| `OPENAI_BASE_URL` | **Leave unset** in production (the default is `https://api.openai.com`). It exists only to point tests at a local mock; the function refuses any other remote address | No | n/a |
| Supabase URL and secret / service-role key **inside the function** | Injected by the Supabase Edge Function runtime. Nothing to configure | No | Anywhere. Never copy them into a file or a variable |
| GitHub Actions secrets | **None.** The workflow uses no secrets | n/a | n/a |

Hosted OpenAI use also needs a decision about the account and its data terms first
(see [AI data disclosure](ai-data-disclosure.md#before-real-use)). The two secrets are set,
but the account terms, retention settings and spend limit have not been reviewed or confirmed
here.

`npm run check:secrets` and `npm run check:build-output` fail the build if a key, a
secret name, an environment file or a hidden-column name ends up in the repository or in
what the browser receives.

## Hosted Supabase

The project exists and steps 1, 4 and 6 are done for synthetic data (see
[Current status](#current-status)). Steps 2, 3, 5, 7 and 8 are open or only partly
checked, as marked. The steps below are the order for a new project, performed manually and
with explicit approval:

1. **Link and apply the schema.** `supabase link`, then `supabase db push` applies
   `supabase/migrations/` in order. **Never** apply `seed.sql`: it is synthetic and refuses
   to run where a non-`@example.com` account exists. Hosted demo accounts are a separate
   decision.
2. **Auth settings** (the local `config.toml` does not configure a hosted project):
   public sign-ups **off**; minimum password length 8 or more; site URL and redirect URLs
   set to the real domain; check which JWT signing key the project uses (an asymmetric
   key lets `getClaims()` verify locally; see [supabase.md](supabase.md#authentication-and-jwts)).
3. **API exposure.** Confirm the `private` schema is **not** in the exposed schemas, and
   that new tables are not exposed automatically.
4. **Create the users and `employees` rows.** Roles come from `employees.role`, never
   from the user's metadata. A user with no row has no access. For the synthetic demo
   project, the Auth users are created in the Dashboard and the rows come from
   `supabase/hosted/seed-demo.sql` (see [Hosted demo data](#hosted-demo-data)).
5. **Verify RLS on the hosted project with read-only queries before anyone signs in**: as an
   employee token, `ai_insights`, `ai_insight_generations` and another employee's reviews
   return nothing; selecting `created_by`, `approved_by`, `generation_id` or
   `source_review_hash` is refused. Do not run the destructive local test suites against it.
6. **Deploy the function:** `supabase functions deploy generate-insight` (the committed
   `config.toml` keeps `verify_jwt = true`), then set the two secrets above. **Done for
   `crystal-people-demo`:** the function is ACTIVE (version 1) with `verify_jwt` on, and
   both secret names are configured. Authenticated invocations have succeeded: the 19 December 2026 smoke test ([record](#hosted-smoke-test-record-19-december-2026)) and a later production-app run ([details](#production-ai-workflow-testing)).
7. **Check the function's limits.** One 80-second deadline, started when the request
   arrives, covers every provider attempt, retry wait and the repair request. After it, only
   database calls remain, so the **estimated** latest reply is 100 seconds (80 plus two
   database calls of at most 10 seconds each). That estimate **assumes every database and
   auth request is bounded**: each is aborted after 10 seconds by the function's own timer
   (`REST_REQUEST_TIMEOUT_MS`, tested with fake timers in `supabase-rest.test.ts`), and it
   relies on the runtime honouring that abort. It **excludes** edge cold start and platform
   routing, which happen before the function's clock starts and were not measured on a hosted
   project. If every database call hangs, the handler skips optional work (the request-count
   write, a repeat attempt to mark the run failed) to stay inside the estimate; it does not
   promise a reply at exactly 100 seconds. The Server Action stops waiting at 110, the page
   asks Vercel for `maxDuration = 120`, and a run is presumed dead at 180. The numbers live in
   `_shared/generation-limits.ts`, and `generation-budget.test.ts` fails if they stop fitting
   together. Supabase documents a 150-second request idle timeout (and a 150-second wall clock
   on the free plan), and Vercel documents a 300-second maximum on Hobby, so 100 and 120 fit;
   confirm both against the plans actually used before the first real run. **Not verified on
   a hosted project.** If a start-run reply is lost after the run was saved, the run stays
   `running` and that employee gets `generation_in_progress` for up to 180 seconds, then the
   run is recovered as `run_abandoned` and a new one starts.
8. **Run one generation on synthetic data first**, and read the Edge Function's logs for the
   fixed fields only.

## Hosted demo data

**Current state:** the hosted project holds the synthetic dataset this script writes (1
`review_settings` row, 21 employees, 164 reviews, 3 employees linked to Auth users). At the time of that read-only count there were no
insights or generation runs. Since then the hosted database has gained two generation
records and two insights, both approved (see [Current status](#current-status)). This page does not record who ran the seed or how. Local and CI tests never touch a hosted project; they use only a local
scratch database. `supabase/hosted/seed-demo.sql` initializes the disposable synthetic
demo project (`crystal-people-demo`, ref `mwttntymcrrfbktgjglb`) after the migrations are
applied. It is separate from the local seed: `supabase/seed.sql` still creates Auth users
with a public password, is still local-only, and is not changed by this. `supabase db
reset` and `supabase db push` never run the hosted file.

**What it writes**, in one transaction: the `review_settings` row (January to December
2026), Marcus Hale (manager), 20 employees and the same 164 reviews as the local baseline.
It links `employees.auth_user_id` to the Auth users by looking up their email addresses
(`marcus.hale@example.com`, `amara.okafor@example.com`, `bastian.lindqvist@example.com`).
It never writes to `auth.users` or `auth.identities`, never updates or deletes a row, and
creates no insights or generation runs.

### Prerequisites

1. The 13 migrations are applied with `supabase db push`. The script checks that the 12
   versions it depends on are recorded in `supabase_migrations.schema_migrations`. The
   13th (`20261221090000`, which revokes unused `service_role` privileges) does not change the
   schema the seed writes to, so the script neither requires it nor rejects it.
2. The three Auth users exist in the Dashboard (**Authentication → Users**, created by the
   owner, with sign-ups still off), with exactly these email addresses, **email-confirmed**
   (create them with "Auto Confirm User" ticked, or confirm them), and the passwords set by
   the owner. Passwords never go in the repository.
3. `psql` 10 or later (the script uses `\if`). It does **not** run in the Dashboard SQL
   editor: that editor has no psql variables or meta-commands, so the script is not valid
   there and nothing would be checked.
4. A connection to the project as the `postgres` role. Use the **direct** connection
   (`db.mwttntymcrrfbktgjglb.supabase.co`, IPv6) or the **session pooler** (port 5432,
   user `postgres.mwttntymcrrfbktgjglb`). Let `psql` prompt for the password.

### Running it (owner, manual, after review)

```bash
psql "<connection string from Dashboard → Connect, without the password>" \
  -v expected_project_ref=mwttntymcrrfbktgjglb \
  -f supabase/hosted/seed-demo.sql
```

Read the project ref in the Dashboard URL and compare it with the one above before
running. On success the last line is `seed-demo: inserted 1 review_settings row, 21
employees, 164 reviews, 3 Auth links. Verified.`

### What stops it (nothing is written in any of these cases)

| Check | Refuses when |
|---|---|
| Operator guard | `-v expected_project_ref` is missing (non-zero exit) or is not `mwttntymcrrfbktgjglb` |
| Connection identity | psql's `HOST` is not `db.<ref>.supabase.co` **and** its `USER` is not `postgres.<ref>` |
| Privileges | the session user is not `postgres` or `supabase_admin` (the review insert guard needs one of them) |
| Schema | any of the 12 migration versions is not recorded, or an application table is missing |
| Auth users | any of the three is missing, appears twice, is unconfirmed, deleted or banned |
| Existing data | `employees`, `performance_reviews`, `review_settings`, `ai_insights` or `ai_insight_generations` holds anything other than **exactly** this dataset |
| Result | after inserting, the stored rows are not equal to the dataset (1 settings row, 21 employees, 164 reviews, 3 links) |

Running it twice is safe: on a database that already holds exactly this dataset it changes
nothing and says so. Once the demo is used (a manager adds a review, an insight is
generated) the script refuses, by design. It never repairs or overwrites a changed database.

### The project identity check has a limit

SQL inside the hosted database can not learn which Supabase project it belongs to, and
`session_user` is `postgres` in every project. The script therefore checks the address
the **client** connected to, which psql reports in its `HOST` and `USER` variables, plus
the typed `expected_project_ref`. That stops a wrong or mistyped target. It can not stop a
person who deliberately spoofs the host name, and it is only as reliable as the connection
string used. The final check is the owner comparing the Dashboard URL with the ref.

### Validation after running (read-only)

```sql
select (select count(*) from public.employees) as employees,        -- 21
       (select count(*) from public.performance_reviews) as reviews, -- 164
       (select count(*) from public.review_settings) as settings,    -- 1
       (select count(*) from public.employees where auth_user_id is not null) as linked; -- 3
select e.email, e.role, u.email_confirmed_at is not null as confirmed
from public.employees e join auth.users u on u.id = e.auth_user_id order by e.email;
```

Then continue with step 5 above (RLS checks with real tokens) before anyone signs in.

### Local tests for the script

`tests/integration/hosted-seed.test.ts` (part of `npm run test:integration`) runs the
real, unmodified script against a throwaway database inside the **local** Supabase Postgres
container, with the local schema and migration versions. It connects only to `127.0.0.1`
(the host name the script checks is just a label there) and never to a hosted project. It
covers: the counts, the settings row, the Auth-to-employee mapping with random ids,
equality with the local seed's data, rollback after a mid-run failure and after a
verification failure, a repeat run, a mismatched host, ref and missing ref, a missing,
unconfirmed, deleted or banned Auth user, a missing migration, and every kind of
unexpected existing data. Not covered: a real hosted connection, the Dashboard's Auth
user creation, and the pooler's own behaviour.

## Vercel

Current production deployment (live):

| Item | Value |
|---|---|
| Vercel project | `crystal-people` |
| Production URL | `https://crystal-people-alpha.vercel.app` |
| Production branch | `main` |
| Framework | Next.js |
| Node.js runtime | 24.x |

No preview URLs or other deployment settings are recorded here. The deployment settings
above come from the project owner. This documentation update did not change them.

Requirements the application places on any Vercel project:

- Node.js **24.15.0 or later, below 25** (`engines` in `package.json`).
- Framework: Next.js (App Router, Cache Components, `proxy.ts`). Build command `npm run build`.
- Environment variables: the two `NEXT_PUBLIC_` values above, set **before** the build
  (they are inlined into the browser bundle at build time). Nothing else is required.
- **No** service-role key, no Supabase secret key, no OpenAI variable. If a Vercel
  environment ever lists one, that is a mistake.
- Expect `npm run check:build-output` to be part of the build gate if you add one.
- Playwright and the local suites do not run on Vercel.

## Checked on the hosted project, and what is still open
Checked read-only: the project uses an ES256 signing key (published at its JWKS endpoint);
publishable and secret keys exist, and the legacy `anon` / `service_role` keys are still
enabled (disable them once nothing needs them); sign-ups are off; the region is Mumbai; the
`generate-insight` function is deployed (ACTIVE, version 1) with `verify_jwt` enabled and the
secret names `OPENAI_API_KEY` and `OPENAI_MODEL` configured; Row Level Security is enabled on
every `public` table. Still open: that `getClaims()` verifies locally in the running app, the
Auth site and redirect URLs (still `localhost`), and the items below. (An authenticated
invocation of the hosted function succeeded on 19 December 2026, and a later generation ran through the production Vercel app.)

## `public.rls_auto_enable()`
The Supabase security advisor warns that `public.rls_auto_enable()` is a `SECURITY DEFINER`
function executable by `anon` and `authenticated`. It is **not** created by this repository's
migrations. It is the function behind the project's `ensure_rls` event trigger, which turns
on Row Level Security for any new table created in `public`. It takes no arguments and does
nothing useful outside that event trigger: a direct call through the API is refused with an
error and changes nothing. Revoking execution is optional hygiene, not a security fix. It is
a hosted change and has not been made. Its ACL was not fully assessed in the service-role
review (see [Service-role privilege verification](#service-role-privilege-verification)).

## Still to verify after deployment
- That the Edge Function and Vercel time limits are enough for a real generation.
- Over repeated runs: that `gpt-6-luna` keeps passing the validator, what it costs, and how long
  answers take (the 19 December 2026 run succeeded in 8,915 ms; timing of the later run is not recorded here; the quote and evidence rules are strict and a
  real model may need prompt changes).
- That Vercel honours `maxDuration = 120` on the employee page's Server Action (a generation has run through the production Vercel app, but `maxDuration` behavior was not specifically tested, for example under slow responses).
- OpenAI's retention and data-control terms for the account actually used.
- That the Supabase runtime injects the key variables the function reads (`SUPABASE_URL`, and the publishable and secret keys in either their new dictionary form or the legacy names; the function accepts both) and that the function's JWT check behaves as expected for a real signed-in manager. (`verify_jwt` is reported as enabled for the deployed function; that is a configuration state, not a tested invocation.)
- OpenAI's spend limit for the account (set one before the first real request; this project only counts runs and tokens, it does not see a bill).
- That the Supabase Auth site URL and redirect URLs match the production domain (last recorded as `localhost`; password sign-in does not depend on them, but re-check).

None of these is claimed anywhere in this repository as done.

## Rollback and safety notes

- Migrations are forward-only; to change one that has been pushed, add a new migration.
- `ai_insights` rows are history, never deleted by the application. To stop all
  generation, remove the `OPENAI_API_KEY` secret: the function then answers `not_configured`
  and nothing else changes.
- Rotating the OpenAI key needs only a new secret value; no code or deploy changes.

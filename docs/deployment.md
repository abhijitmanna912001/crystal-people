# Deployment prerequisites

**Nothing has been deployed.** There is no hosted Supabase project, no Vercel
project, no deployed Edge Function and no OpenAI account configured, and the
repository is not linked to any of them (`supabase status` says "Not linked"). This
page lists what has to be true before that happens, and exactly where each real value
will go. It is a checklist, not a record of anything done.

The commands that change a hosted project (`supabase link`, `login`, `db push`,
`functions deploy`, `secrets set`, `config push`) are **never run by this repository's
tooling, tests or CI**. They are manual steps for the project owner, in Task 12.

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
(see [AI data disclosure](ai-data-disclosure.md#before-real-use)).

`npm run check:secrets` and `npm run check:build-output` fail the build if a key, a
secret name, an environment file or a hidden-column name ends up in the repository or in
what the browser receives.

## Hosted Supabase

Create the project in the dashboard (choose a region near Vercel's), then, manually and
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
4. **Create the real users and `employees` rows.** Roles come from `employees.role`, never
   from the user's metadata. A user with no row has no access.
5. **Verify RLS on the hosted project with read-only queries before anyone signs in**: as an
   employee token, `ai_insights`, `ai_insight_generations` and another employee's reviews
   return nothing; selecting `created_by`, `approved_by`, `generation_id` or
   `source_review_hash` is refused. Do not run the destructive local test suites against it.
6. **Deploy the function:** `supabase functions deploy generate-insight` (the committed
   `config.toml` keeps `verify_jwt = true`), then set the two secrets above.
7. **Check the function's limits.** The function allows itself 100 seconds for all provider
   attempts, and the manager's page asks Vercel for `maxDuration = 120`. Confirm that the
   Supabase plan's Edge Function time limit and the Vercel plan's function duration limit
   both allow that; lower the constants (`PROVIDER_DEADLINE_MS` in `handler.ts`, `maxDuration`
   on the page) if they do not. **Not verified here.**
8. **Run one generation on synthetic data first**, and read the Edge Function's logs for the
   fixed fields only.

## Vercel

- Node.js **24.15.0 or later** (`engines` in `package.json`).
- Framework: Next.js (App Router, Cache Components, `proxy.ts`). Build command `npm run build`.
- Environment variables: the two `NEXT_PUBLIC_` values above, set **before** the build
  (they are inlined into the browser bundle at build time). Nothing else is required.
- **No** service-role key, no Supabase secret key, no OpenAI variable. If a Vercel
  environment ever lists one, that is a mistake.
- Expect `npm run check:build-output` to be part of the build gate if you add one.
- Playwright and the local suites do not run on Vercel.

## What can only be verified after hosting

- The project's JWT signing method, and that `getClaims()` verifies locally.
- That publishable and secret keys exist and whether the legacy `anon` / `service_role`
  keys are still enabled.
- That public sign-ups are really off and which region the project is in.
- That the Edge Function and Vercel time limits are enough for a real generation.
- That OpenAI accepts the chosen model with these request settings, how long a real answer
  takes, what it costs, and that the answer passes the validator (the quote and evidence
  rules are strict and a real model may need prompt changes).
- OpenAI's retention and data-control terms for the account actually used.
- That the Supabase runtime injects the key variables the function reads (`SUPABASE_URL`, and the publishable and secret keys in either their new dictionary form or the legacy names; the function accepts both) and that `verify_jwt` is on for the deployed function.
- OpenAI's spend limit for the account (set one before the first real request; this project only counts runs and tokens, it does not see a bill).
- That the GitHub workflow passes on GitHub (it has only been run command by command locally).

None of these is claimed anywhere in this repository as done.

## Rollback and safety notes

- Migrations are forward-only; to change one that has been pushed, add a new migration.
- `ai_insights` rows are history, never deleted by the application. To stop all
  generation, remove the `OPENAI_API_KEY` secret: the function then answers `not_configured`
  and nothing else changes.
- Rotating the OpenAI key needs only a new secret value; no code or deploy changes.

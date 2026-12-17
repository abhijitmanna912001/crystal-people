# Supabase

Phase 0 sets up the Supabase **tooling and conventions** only. There is no
schema, no authentication code, no Edge Function and no hosted project yet.
Those arrive in later phases.

## Local development vs hosted Supabase

| | Local stack | Hosted project |
|---|---|---|
| Where it runs | Docker containers on your machine, started by the CLI | Supabase's platform |
| Created with | `npx supabase start` | The Supabase dashboard (not created yet) |
| Keys | Printed by `supabase start`, unrelated to any hosted key | Dashboard, Settings, API Keys |
| Data | Disposable. `supabase db reset` rebuilds it from migrations and `seed.sql` | Real. Never reset or seed carelessly |
| Changed by | Anything you run locally | Only an explicit `link` and `push` or `deploy`, **never run in Phase 0** |

A local key never grants access to hosted data, and nothing in this repository
is linked to a hosted project (`supabase status` reports "Not linked").

## Required tooling

- **Node.js 24.15.0 or later**, and npm (see the README).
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
app uses 3000, and Playwright uses 3100, so there is no clash.

## Files

| Path | Purpose |
|---|---|
| `supabase/config.toml` | Local stack settings. Validate with `npx supabase config validate`. |
| `supabase/migrations/` | Schema changes, one SQL file per change. Empty in Phase 0 (`.gitkeep` only). |
| `supabase/seed.sql` | Local seed data. Empty in Phase 0. |
| `supabase/functions/` | Edge Functions. Does not exist yet (Phase 7). |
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
- The CLI prints "Skipping migration .gitkeep" while the folder holds only the
  placeholder. That is expected and harmless.
- **Phase 0 forbids** `db push`, `migration up` against a remote, `link`,
  `login`, `functions deploy` and `secrets set`. Each of them changes or
  authenticates against a hosted project.

## Environment variables

The rule: **each secret lives in exactly one place**, and the service-role
(secret) key never enters Next.js, the browser or Vercel.

| Variable | Where | Public? | Used by |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `.env.local`, Vercel | Yes, shipped to the browser | Next.js server and browser clients |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.local`, Vercel | Yes, designed to be public. RLS is what protects data. | Next.js |
| `DEMO_LOGIN_ENABLED`, `DEMO_PASSWORD` | `.env.local`, Vercel (server-only) | No `NEXT_PUBLIC_` prefix. A public demo credential for synthetic data. | Phase 2 demo login |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | **Supabase function secrets only** | No | The `generate-insight` Edge Function (Phase 7) |
| Supabase URL and keys inside a function | Provided by the Edge Function runtime | No | Only where the function needs them |

Rules:

- The service-role / secret key (`sb_secret_...`, or the legacy `service_role`)
  is **never** in Next.js env files, Vercel, the browser, CI or documentation.
- Edge Functions get their Supabase URL and keys from the runtime itself, so
  they are never copied into `.env` files. Supabase documents a
  `@supabase/server` helper for this and is deprecating the legacy `anon` and
  `service_role` keys in early 2027, so new code uses publishable and secret
  keys. Phase 7 decides the exact function pattern.
- Local-only values go in `.env.local` (git-ignored). `.env.example` lists names
  only. `supabase/functions/.env*` and `supabase/signing_keys*.json` are
  git-ignored too.
- Put API keys in the `apikey` header and user tokens in `Authorization`.
  Never send a publishable or secret key as a bearer token.
- Real values are never committed, pasted into docs, or put in CI. The GitHub
  workflow uses no secrets.

## Authentication and JWTs (findings, nothing configured yet)

Read from the official Supabase docs in Phase 0.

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
  manager role itself (Phase 7). `getClaims()` is meant for tokens issued by
  Supabase Auth only.
- **Before authentication is built, nothing needs to be configured.** Local
  development works with the CLI defaults. The signing-key state of a hosted
  project can only be checked once one exists (see below).

Defaults in `config.toml` to revisit in **Phase 1/2**, not changed now:
`auth.enable_signup = true` (our plan disables public sign-ups on the hosted
project), `auth.minimum_password_length = 6`, and `auth.site_url` and redirect
URLs (they point at port 3000 and need no email flows for our login).

## What can only be verified after a hosted project exists

- Whether the project signs with an asymmetric key or the legacy secret
  (Dashboard, JWT Signing Keys).
- That `getClaims()` verifies locally on that project.
- That publishable and secret keys exist, and whether legacy `anon` and
  `service_role` are still enabled.
- That public sign-ups are disabled, and the project region (it affects latency
  from Vercel).
- Function secrets (`supabase secrets list`), once there is something to set.

No signing key is changed automatically, and none will be without an explicit
decision, because rotation affects every signed-in user.

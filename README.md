# Crystal People

Lightweight employee performance management for a team of about 20.
Managers submit monthly reviews. Employees see their own history, trends and
manager-approved AI insights.

**Status:** Phase 0 scaffold. No authentication, database or features yet.

## Stack

Next.js (App Router, Cache Components) · React · TypeScript · Tailwind CSS v4 ·
ESLint. Supabase tooling is set up (no schema or auth yet). OpenAI arrives in
a later phase.

## Run locally

Requires Node.js 24.15.0 or later (Node.js 26 also works). Next.js itself
runs on older versions, but the test tooling (Vitest 5, jsdom 31) does not.

```bash
npm install
npm run dev        # http://localhost:3000
```

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm run check` | Lint and typecheck |
| `npm test` | Unit and component tests (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright) against a production build |
| `npm run check:cache-boundaries` | Fail on caching the architecture does not approve |
| `npm run test:scripts` | Tests for the cache-boundary check |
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
7. `npm run build` (the only production build in the workflow)
8. Install Playwright Chromium, then `npm run test:e2e` against that build

**Inspecting a failed run:** open the repository's **Actions** tab, choose the
run, and open the failing step to read its log. If the end-to-end step failed,
download the `playwright-report` artifact from the bottom of the run page
(kept for 7 days). Unzip it, then run `npx playwright show-report <folder>` or
open `index.html`. Traces for retried tests are in `test-results/`, and
`npx playwright show-trace <trace.zip>` opens them.

**Running the same checks locally:**

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:scripts && npm run check:cache-boundaries
npm run build
E2E_USE_EXISTING_BUILD=1 npm run test:e2e   # reuse the build above, as CI does
```

`npm run test:e2e` on its own also works locally: it builds the app first.
`E2E_USE_EXISTING_BUILD=1` is only for reusing a build you already made, and
fails with a clear message if there is none. Install the browser once with
`npx playwright install chromium`.

## Supabase (local)

The Supabase CLI is a pinned dev dependency. Run it with `npx supabase`.
Starting the local stack needs a container runtime (Docker Desktop, OrbStack
and similar). Checking the config does not.

```bash
npx supabase config validate   # offline, no Docker needed
npx supabase start             # local stack in Docker
npx supabase status            # local URL and keys
npx supabase stop
```

`supabase/migrations/` and `supabase/seed.sql` are empty until Phase 1. Nothing
is linked to a hosted Supabase project, and Phase 0 never pushes or deploys to
one. Details, conventions and the JWT findings: [docs/supabase.md](docs/supabase.md).

## Environment

Copy `.env.example` to `.env.local` once Supabase is configured. Never commit
real values. Only the two `NEXT_PUBLIC_` Supabase values reach the browser. The
service-role (secret) key never enters this app, and the OpenAI key lives only
in Supabase Edge Function secrets.

## Docs

- [Folder and rendering conventions](docs/folder-conventions.md)
- [Supabase setup, conventions and environment variables](docs/supabase.md)

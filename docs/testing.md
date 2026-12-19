# Testing

Every suite uses **synthetic data only** and, wherever OpenAI is involved, a **mock**.
No suite needs a real credential, and none can reach a hosted project: the helpers
refuse anything but a loopback Supabase URL. (The AI browser suite reads the local
stack's own throwaway service keys from `supabase status`, only to prove they appear
nowhere in what the browser or the logs receive.)

## The suites

| Suite | Command | Needs | Runs in CI | What it proves |
|---|---|---|---|---|
| Lint | `npm run lint` | Node | **Yes** | ESLint, including React hooks rules |
| Typecheck | `npm run typecheck` | Node | **Yes** | Route types, then `tsc --noEmit` over `src`, tests, scripts and e2e |
| Unit and component | `npm test` (Vitest) | Node | **Yes** | Components, actions, queries, validators; and the Edge Function's pure modules, handler and REST adapter with **mocked** ports and a mocked OpenAI |
| Script tests | `npm run test:scripts` | Node, Git | **Yes** | The helper scripts: Node version guard, cache-boundary check, build-output scan, secret and data check, Supabase env, type generation |
| Cache boundaries | `npm run check:cache-boundaries` | Node | **Yes** | No shared caching of authenticated data |
| Secrets and data | `npm run check:secrets` | Node, Git | **Yes** | No credential, private key, environment file, saved session, real-looking email or generated insight is committed, and the `.env.example` templates hold placeholders only |
| pgTAP | `npm run test:db` | Local Supabase | **Yes** | Grants, RLS, constraints, guard triggers, hashing, staleness, approval, cost limits, in SQL |
| Database types | `npm run check:db-types` | Local Supabase | **Yes** | `src/types/database.ts` matches the migrations |
| Integration | `npm run test:integration` | Local Supabase, Docker | **Yes** | Access over PostgREST for anonymous, employee and manager; the insight flow; evidence parity (TypeScript against SQL, 20 cases); **two-connection concurrency tests** (an approval racing a review edit, concurrent approvals, concurrent generation, the daily cap); API-level races |
| Hosted seed script (part of Integration) | `tests/integration/hosted-seed.test.ts`, run by `npm run test:integration` | Local Supabase, Docker | **Yes** | The real, unmodified `supabase/hosted/seed-demo.sql` against a throwaway database inside the **local** Postgres container (38 tests): counts, Auth-to-employee links, rollback, repeat run, and every refusal path. **Local scratch database only. It does not connect to or modify the hosted Supabase project, and it is not a hosted deployment or a hosted seed run.** See [deployment.md](deployment.md#hosted-demo-data) |
| Build | `npm run build` | Local Supabase public values | **Yes** | The production build compiles |
| Build output | `npm run check:build-output` | A build | **Yes** | The build's browser files and prerendered pages hold no secret, key name, service-only function name, hidden column name, seeded email or review text |
| Browser (existing) | `npm run test:e2e` (Playwright) | Local Supabase, a build | **Yes** | Sign-in, route isolation, the review lifecycle, the employee dashboard, the insight panels |
| **Edge Function runtime** | `npm run test:functions` | Local Supabase, `npm run functions:serve` | **No, local only** | The real function in the real edge runtime (JWT check, REST, RLS, SQL functions) with a mocked OpenAI: authorization, caching, cooldown, cap, concurrency, stale runs, failures, logs, and the shared generation deadline in **real time**. **Takes about 3 minutes** (48 tests), because two of them wait for the real 80-second deadline on purpose |
| **AI browser suite** | `npm run test:e2e:ai` | Local Supabase, `npm run functions:serve`, a build | **No, local only** | The whole AI feature in a real browser against the real function and a mocked OpenAI (47 tests; see `e2e-ai/README.md`) |

**Why the last two are not in CI.** They need the Supabase edge-runtime container, a
running `supabase functions serve`, and a mock OpenAI server on the host. The workflow
starts the stack with `edge-runtime` excluded to stay light. Adding them is possible
(start the edge runtime, serve the function, run the two commands) but has not been done
or tried. Everything the Edge Function does that *can* be tested without the runtime
(the handler, the REST adapter and its 10-second request limit, configuration, every shared module, the shared generation deadline with a fake clock) **is** in `npm test`.

**Latest verified CI run.** GitHub Actions run
[50282976346](https://github.com/abhijitmanna912001/crystal-people/actions/runs/50282976346)
(workflow `.github/workflows/ci.yml`, event `pull_request`, PR #1, commit `af38593`)
finished with **success** on 2026-12-18. It ran Vitest (2392 tests), the script tests
(186), the integration suite (191 tests, including the 38 hosted-seed tests) and
Playwright (218 tests). PR #1 was then squash-merged into `main` at `a968e89`; that
merge's own push run was still in progress when this was written, so it is not
recorded here. CI runs on GitHub's runners against a **local** Supabase stack and
mocks. It says nothing about a hosted Supabase project, OpenAI or Vercel. The hosted
Edge Function was exercised by a manual smoke test and later manual production-app testing
(see below), and the Vercel deployment has no automated test. `npm run test:functions` and `npm run test:e2e:ai`
are not part of CI and have been run only locally.

**Latest local runs (not CI).** These were run on a developer machine (Node 26.7, before the
current Node 24-only engine requirement was adopted; CI uses Node 24) against the local Supabase stack, on the final code of the shared-deadline change, and
say nothing about GitHub Actions. This change's CI results are on its pull request and are not
recorded here; the last CI run recorded in this file is the one above. Later runs of the same workflow on `main`, up to
the push of PR #5 (`f7be464`, 2026-12-18), also finished with success on GitHub. Their test
counts are not recorded here.

| Suite | Command | Result |
|---|---|---|
| Unit (includes the Edge Function unit tests) | `npm test` | 2465 passed |
| Scripts | `npm run test:scripts` | 186 passed |
| Database | `npm run test:db` | 594 passed |
| Integration | `npm run test:integration` | 191 passed |
| Playwright, full suite | `npm run test:e2e` | 218 passed |
| Edge Function runtime (needs `npm run functions:serve`; not in CI) | `npm run test:functions` | 48 passed (about 3 minutes) |
| AI browser suite (needs `npm run functions:serve`; not in CI) | `npm run test:e2e:ai` | 47 passed (about 2 minutes) |

The last two were re-run successfully after the final test changes. Lint, typecheck, build and
the cache and secrets checks also passed. All of this used the local Supabase stack and a mocked
OpenAI. No automated test touches a hosted Supabase project, real OpenAI or the Vercel deployment.

**Manual hosted smoke test (19 December 2026).** Separate from every suite above: one live
hosted generation succeeded and, before approval, the employee-side view showed no draft. It is
a manual check, not automated coverage. Record and limits:
[deployment.md](deployment.md#hosted-smoke-test-record-19-december-2026).

**Manual production testing (after the smoke test).** The project owner used the live Vercel
app to run a second generation and approve both insights. This is manual, unautomated and not
exhaustive: it does not cover every authentication, authorization, RLS, timeout or failure
scenario. See [deployment.md](deployment.md#production-ai-workflow-testing).

## Running everything locally

One-time: Docker running, then

```bash
npm ci
npx playwright install chromium
npx supabase start                            # applies migrations and the seed
cp supabase/functions/.env.example supabase/functions/.env   # placeholders are enough
```

CI-compatible checks, in the order CI runs them:

```bash
npm run lint && npm run typecheck && npm test
npm run test:scripts && npm run check:cache-boundaries && npm run check:secrets
set -a; eval "$(node scripts/local-supabase.mjs)"; set +a    # public URL and key only
npm run test:db && npm run check:db-types && npm run test:integration
npm run build && npm run check:build-output
E2E_USE_EXISTING_BUILD=1 npm run test:e2e
```

Local-only suites (second terminal for the function):

```bash
npm run functions:serve                      # keep running; wait for "Serving functions on ..."
npm run test:functions
npm run test:e2e:ai                          # needs the build from above
```

## Data, baselines and repeat runs

- **The seed is the baseline:** 164 reviews, none edited, three logins, no insights, no
  runs. The suites that write restore it before and after, and the AI browser suite checks
  it at the start and the end of the run and **fails the run** if it is not intact (this
  caught a test that edited a seeded review and did not put it back). `npm run db:reset`
  rebuilds everything.
- **A seeded review is never left changed.** A test that must change one saves it first
  and restores it afterwards, timestamp included.
- **Auth rate limit.** The local Auth service allows 30 sign-ins per 5 minutes per IP.
  The suites sign in once per account. A full run of both Playwright suites uses roughly
  40. **Wait a few minutes between full runs.** Two full runs back to back once failed on
  sign-in tests and passed after a pause; that is the likely cause but was not confirmed.
- **No sleeping through limits, with one exception.** Tests move a run's timestamp to make
  a 60-second cooldown or a 180-second stale run "old", and observe a live countdown by
  polling. Unit tests move a fake clock to cross the 10-second request limit and the
  80-second generation deadline. The one exception is on purpose: two tests in
  `npm run test:functions` wait for the real 80-second deadline in the real edge runtime.
- **Concurrency tests are kept separate from single-session tests.** pgTAP is one session
  and can not interleave two writers. `insight-concurrency.test.ts` and
  `generation-controls.test.ts` hold one real connection open to force an exact
  interleaving; `insight-api-races.test.ts` races independent API requests. Do not replace
  them with unit tests.

## Flakiness

Checked by repetition when the AI browser suite was completed: the AI browser suite 5 runs in a row, the three
concurrency integration files 5 runs, the insights unit tests 5 runs, all without a failure.
Mutation checks: with the staleness trigger disabled, or the daily cap removed, the matching
browser test fails. See [submission.md](submission.md#known-limitations-and-future-improvements) for what was
not covered.

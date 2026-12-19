# End-to-end tests for AI Performance Insights

Part of the project's [test suites](../docs/testing.md). Feature background: [AI Performance Insights](../docs/ai-insights.md).

Local, Docker-dependent. **Not** part of `npm run test:e2e` and not run in CI.

| Suite | Command | Needs | Where |
|---|---|---|---|
| Unit and component | `npm test` | nothing | CI and local |
| pgTAP | `npm run test:db` | local Supabase | local |
| API and two-connection database tests | `npm run test:integration` | local Supabase | local |
| Edge Function (real runtime, mocked OpenAI) | `npm run test:functions` | local Supabase + `npm run functions:serve` | local |
| Browser, existing app | `npm run test:e2e` | local Supabase + `npm run build` | CI and local |
| **Browser, AI insights (this folder)** | `npm run test:e2e:ai` | local Supabase + `npm run functions:serve` + `npm run build` | local only |

Run order for this suite: `npx supabase start`, `npm run functions:serve` (another
terminal), `npm run build`, `npm run test:e2e:ai`. It checks each of those first.

The OpenAI at the other end is a mock the suite starts itself on loopback. No real
key is used and nothing leaves the machine. All data is the synthetic seed.

## How it is arranged

- One worker, tests in order. The files share one database, one mocked provider and
  the per-employee cooldown, so they run one after another, each from an empty world
  (`resetWorld`).
- `support/global-setup.ts` starts the mock (and a control port the tests use to read
  its call count and queue scenarios), the Next.js server with its log written to
  `test-results-ai/next-server.log`, and signs three people in for direct API calls. When the run ends it
  stops them and checks the database is back to its seed (164 reviews, none edited,
  three logins, no insights or runs).
- Nothing sleeps through a limit. A cooldown or a stale run is made old by moving the
  run's timestamp (`ageRuns`); a live countdown is observed by polling.

## What each file covers

| File | Covers |
|---|---|
| `manager-journey.spec.ts` | Open an employee, generate with the mock, inspect summary, strengths, improvement areas, goals and evidence, an invalid edit, edit and save (original output kept), reject, generate again, approve (read-only, approver, date), review change, supersede |
| `employee-workflow.spec.ts` | Own approved insight; drafts, rejected and superseded never shown; another employee sees nothing; insight disappears when a review changes and returns only when a new one is approved; every evidence reference resolves to the right month, field, words and score |
| `generation-controls.spec.ts` | Minimum reviews, cache hit (no provider call), cooldown with live countdown, daily cap, run in progress, stale-run recovery, double click and two tabs, replacing a draft: confirmation, unsaved edits, cancel, failed attempt, success |
| `security.spec.ts` | Signed-out access, employee against the manager's actions and replayed Server Action requests, forged status/approver/time, cross-employee access, hidden columns and generation records over the API, no secret or manager code in the browser, no sensitive text in the application or Edge Function logs, one tab used by several people (and Back), several people at once |

The database-level races (concurrent generation, the daily cap, an approval against
a review edit, concurrent approvals) stay in `tests/integration/`, where one
connection is held open to force an exact interleaving, plus
`insight-api-races.test.ts`, which races real API requests.

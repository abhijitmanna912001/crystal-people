# Crystal People

Lightweight employee performance management for a team of about 20. Managers write a
monthly review for each employee. Employees see their own history and trends. Managers
can also ask an AI to draft an insight from the review evidence, which an employee sees
only after a manager approves it.

## Live demo

**[https://crystal-people-alpha.vercel.app](https://crystal-people-alpha.vercel.app)** (live demo, synthetic data only)

### Demo accounts

| Account | Email | Password | Role |
|---|---|---|---|
| Marcus Hale | marcus.hale@example.com | `V9#qL2!mR7@xT5pK` | Manager |
| Amara Okafor | amara.okafor@example.com | `H4$wN8^cY3!jP6zB` | Employee |
| Bastian Lindqvist | bastian.lindqvist@example.com | `D7@fK5#uM9&vR2sQ` | Employee |

> **Warning: demo credentials.**
> - These credentials are for the synthetic demo environment only.
> - The manager account has manager-level permissions. Anyone with these credentials can access manager functionality.
> - Do not use these credentials with real employee data.
> - Do not enter confidential, personal, or sensitive information into this demo.
> - These accounts and their passwords are publicly disclosed intentionally for demonstration purposes.

A short tour: sign in as Marcus Hale, open an employee, and review the monthly scores and
feedback. Sign in as Amara Okafor to see the employee view of the same data.

## What the application does

Crystal People has two roles. The role is stored in the `employees` table, never taken
from the sign-in token.

| Role | Can do |
|---|---|
| Manager | See the whole team, write and edit monthly reviews, generate AI insight drafts, edit and approve or reject them |
| Employee | See only their own review history, trends, manager feedback and approved insight |

Each monthly review holds three scores from 1 to 5 (**Output Quality**, **Attendance**
and **Teamwork**) and written manager feedback. A month with no review shows as "No
review" (or "Pending" for the current period), never as a zero.

## Key features

Implemented:

- Email and password sign-in with Supabase Auth. Public sign-up is off.
- Manager dashboard, employee pages and a monthly review form (create and edit).
- Employee dashboard at `/employee`: monthly score chart and table, per-criterion
  performance, and a feedback timeline.
- **AI Performance Insights**, built around manager control:
  - A manager asks for an insight about one employee (needs at least two reviews). An
    Edge Function sends the employee's latest 12 reviews to OpenAI and gets back a
    summary, strengths, improvement areas and next-month goals.
  - Every claim must cite a month and field. Feedback quotes must match the review text. Numeric scores in the prose are rejected.
  - The result is saved as a **draft** visible only to managers. The manager can edit
    the wording, then approve or reject it.
  - An employee sees only an **approved** insight that still matches their current
    reviews. If a review changes, the insight disappears until a new one is approved.
  - Cost controls: reuse for unchanged reviews, a 60-second cooldown per employee, and 30 runs per manager per day.

The AI does not assign or change scores, and it does not make performance decisions. It
drafts wording from existing review evidence. A manager decides what an employee sees.

Not implemented (see [known limitations](docs/submission.md#known-limitations-and-future-improvements)):
assigning employees to managers, a second approver, notifications, a view comparing the
model's original wording with the manager's edits, redaction of personal data in feedback
text, and spend tracking.

## Technology stack

| Area | Technology |
|---|---|
| Web app | Next.js 16 (App Router, Cache Components), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn/ui (Radix UI) |
| Auth and data | Supabase Auth, Supabase PostgreSQL with Row Level Security |
| AI | Supabase Edge Function (Deno) calling the OpenAI Responses API with Structured Outputs |
| Testing | Vitest, Testing Library, pgTAP, Playwright |
| Hosting and CI | Vercel (web app), Supabase (database, auth, Edge Function), GitHub Actions |

## Architecture and security

```
Browser ──► Next.js on Vercel ──► Supabase Postgres + Auth (RLS)
                 │                        ▲
                 └─► Edge Function ───────┘
                     generate-insight ──► OpenAI Responses API
```

- Server Components and Server Actions read and write as the signed-in user, so
  **Row Level Security is the primary access boundary**. Page and action role checks
  are a second layer.
- Authentication and role checks run on the server: `proxy.ts`, route guards, every
  query and Server Action, then RLS and guard triggers.
- An employee can read only their own rows and their own approved, current insight.
- AI insights stay drafts until a manager approves them. Approval is stamped with the
  manager and time by the database.
- The OpenAI API key exists only in Supabase Edge Function secrets. It is never in
  Next.js, the browser, Vercel or CI.
- Supabase service-role credentials must never reach the browser. The Next.js app does
  not use them. The Edge Function gets them from the Supabase runtime.
- Only the public Supabase URL and publishable key reach the browser.
- When a manager generates an insight, that employee's review feedback and scores are
  sent to OpenAI (never name, email or id). Requests use `store: false`, which is not a
  guarantee of zero retention. Read [AI data disclosure](docs/ai-data-disclosure.md).

More detail: [Architecture](docs/architecture.md).

## Local development

Requirements: Node.js 24.15.0 or later below 25 (`engines` in `package.json`), npm, and
a container runtime such as Docker Desktop for the local Supabase stack.

```bash
npm install
npx supabase start                  # local stack; migrations and synthetic seed applied
cp .env.example .env.local          # then fill in the values below
npm run dev                         # http://localhost:3000
```

Environment variables (names from `.env.example`; never commit values):

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase API URL. Local value from `npx supabase status` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public publishable key. Local value from `npx supabase status` |
| `DEMO_LOGIN_ENABLED` | Server-only. Set to `true` to show one-click demo buttons (local synthetic data only) |
| `DEMO_PASSWORD` | Server-only. The local demo password documented in [docs/supabase.md](docs/supabase.md#local-demo-data-and-accounts) |

The local accounts differ from the live demo accounts above. To try AI insights locally
without a real key, use the mocked OpenAI described in
[supabase/functions/README.md](supabase/functions/README.md). `OPENAI_*` variables belong
only in `supabase/functions/.env` (git-ignored), never in `.env.local`. Supabase
details: [docs/supabase.md](docs/supabase.md).

## Testing and validation

| Command | Purpose |
|---|---|
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm test` | Unit and component tests (Vitest, no database) |
| `npm run test:scripts` | Tests for helper scripts |
| `npm run check:cache-boundaries` | Fail on unapproved caching |
| `npm run check:secrets` | Fail if a credential or real-looking data is committed |
| `npm run test:db` | pgTAP database tests (needs local Supabase) |
| `npm run check:db-types` | Fail if `src/types/database.ts` is out of date |
| `npm run test:integration` | API, auth and concurrency tests (needs local Supabase) |
| `npm run build` then `npm run check:build-output` | Production build, then scan it for secrets |
| `npm run test:e2e` | Playwright end-to-end tests (needs local Supabase) |
| `npm run test:functions` and `npm run test:e2e:ai` | Edge Function and AI browser suites, mocked OpenAI. Local only, not in CI |

GitHub Actions (`.github/workflows/ci.yml`) runs everything above except the last row
on pushes to `main` and pull requests. Automated tests use a mocked OpenAI and a local
Supabase stack. Full suite table and run order: [docs/testing.md](docs/testing.md).

## Documentation

| Document | Contents |
|---|---|
| [Architecture](docs/architecture.md) | Components, authentication, schema and RLS, workflows |
| [AI Performance Insights](docs/ai-insights.md) | Generation lifecycle, staleness, evidence, approval, cost controls |
| [AI data disclosure](docs/ai-data-disclosure.md) | What is sent to OpenAI and what `store: false` means |
| [Deployment](docs/deployment.md) | Hosted status, smoke-test and production-testing records, where each value lives |
| [Supabase](docs/supabase.md) | Local stack, migrations, seed data, JWTs, environment variables |
| [Testing](docs/testing.md) | Every suite, what it needs, what CI runs |
| [Submission notes](docs/submission.md) | One-page summary, AI provider choice, known limitations |
| [Folder conventions](docs/folder-conventions.md) | Folder, rendering and caching rules |
| [Edge Function](supabase/functions/README.md), [shared modules](supabase/functions/_shared/README.md) | `generate-insight` contract and modules |
| [AI browser suite](e2e-ai/README.md) | Playwright suite for the AI feature |

## Deployment

| Item | Value |
|---|---|
| Vercel project | `crystal-people` |
| Production URL | https://crystal-people-alpha.vercel.app |
| Production branch | `main` |
| Framework | Next.js |
| Node.js runtime | 24.x |
| Status | Production deployment is live |

Vercel needs only the two `NEXT_PUBLIC_` Supabase variables. Records of the hosted
Supabase project, the hosted generation smoke test (19 December 2026) and later
production AI workflow testing are in [docs/deployment.md](docs/deployment.md).

## Demo limitations and security disclaimer

- This is a **synthetic-data demo**, not approved for real employee data. No employee
  notice, consent, or organizational approval for sending data to OpenAI has been
  obtained.
- The hosted database currently holds two synthetic AI generations and two approved
  insights: one from the 19 December 2026 smoke test, one from later testing on the live
  Vercel app. Production testing was not exhaustive. Output quality, cost and reliability
  across repeated runs are not measured.
- Any manager can generate for and approve any employee's insight. There is no manager
  assignment and no second approver.
- Free-text feedback is sent to OpenAI as written, with no redaction.
- Staleness is deliberately blunt: any change to any review marks the insight stale.
- The demo credentials above are public. Do not enter real or sensitive information.
- Browser tests use Chromium only, and accessibility was not tested with assistive technology.

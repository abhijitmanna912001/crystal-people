# Submission notes

A short, accurate summary for reviewers. **What is and is not true today:** the app is live
on Vercel at https://crystal-people-alpha.vercel.app as a synthetic-data demo (see the
[README](../README.md)). Automated tests run locally and in CI with synthetic data and a
**mocked OpenAI**. A hosted Supabase demo project
(`crystal-people-demo`) holds the migrations and synthetic data, and the Edge Function is
deployed there (active, `verify_jwt` enabled, secret names configured). A live hosted
generation succeeded on 19 December 2026 with synthetic data and left a draft that was
unapproved at the time (see [deployment.md](deployment.md#hosted-smoke-test-record-19-december-2026)).
A second generation was later run through the live Vercel app, and both insights were
approved by the project owner; the hosted database now holds two approved synthetic insights
(see [production testing](deployment.md#production-ai-workflow-testing)). Employee notice, consent, organizational approval, DPA and MAM/ZDR
approval are not done. The demo is not ready for real employee data. CI passes on GitHub (local stack and mocks only; see [testing.md](testing.md)). Details and the checklist
for going further: [deployment.md](deployment.md).

## Technical architecture (one page)

**Crystal People** is a performance-management app for about 20 people. Managers write
monthly reviews (three scores, 1 to 5, and feedback text); employees see their own history
and trends; managers can have an AI draft a review-based insight, which an employee sees
only after a manager approves it.

- **Web app:** Next.js 16 (App Router, Cache Components) with React, TypeScript and Tailwind,
  deployed on Vercel. Server Components read data as the signed-in user; Server Actions write.
  Nothing user-specific is cached in a shared cache (a CI check enforces it).
- **Data and access control:** Supabase Postgres. **Row Level Security is the real boundary:**
  an employee can read only their own rows; a manager can read everything and write
  reviews. Roles come only from the `employees` table, never from the token or metadata.
  Guard triggers enforce the business rules (legal status changes, immutable evidence,
  approver and time stamped from the session) for every writer.
- **Authentication:** Supabase Auth, email and password, sessions in cookies, verified with
  `getClaims()`. Four layers check each request: proxy, route guard, query or action, RLS.
- **AI generation:** a Supabase **Edge Function** (`generate-insight`, Deno) is the only code
  that talks to OpenAI. The key exists only as an Edge Function secret: not in Next.js, the
  browser, Vercel or CI. The function checks the caller is a manager, reads the reviews
  with the manager's own permissions, calls the **OpenAI Responses API with strict
  Structured Outputs and `store: false`**, validates the answer, and saves it as a draft
  through a service-role-only SQL function. It uses the service role for three narrow
  things only.
- **Integrity of the AI output:** every claim must cite a month and field, and feedback
  quotes must be verbatim from that month's review; numeric scores in the prose are
  rejected; the model never touches a score. Evidence can not be edited by a manager.
- **Staleness:** a SHA-256 "source hash" of the employee's latest 12 reviews is stored with
  each insight. A trigger marks insights stale when any review changes, and approval and the
  employee's read policy re-check the hash, so an out-of-date insight can not be approved
  or seen, even if one layer is bypassed.
- **Cost control:** reuse of an existing insight for the same reviews (no model call),
  60 s cooldown per employee, 30 runs per manager per day, one run at a time, 180 s
  stale-run recovery, all decided in one database transaction.
- **Verification:** unit and component tests, pgTAP, API and two-connection concurrency tests,
  Edge Function runtime tests and a real-browser suite, all with a mocked OpenAI.
  See [testing.md](testing.md).

More: [architecture.md](architecture.md), [ai-insights.md](ai-insights.md).

## AI provider choice

**OpenAI, through the Responses API with strict Structured Outputs.** Reasons, and their limits:

- Strict Structured Outputs make the answer's *shape* a guarantee of the API (every field
  present, no extras), which suits a form-like result that is then validated for *truth*
  (evidence, no numeric ratings) by our own code. The Responses API is the one whose Structured Outputs
  format (`text.format`) this project uses. Its documentation was read and the decisions taken from it are recorded in
  `supabase/functions/_shared/README.md` (checked 2026-12-18).
- `store: false`, a request-level setting, keeps responses from being saved for later
  retrieval. It is **not** a promise of zero retention ([disclosure](ai-data-disclosure.md#store-false)).
- The provider is isolated: the only OpenAI-specific code is in `_shared/openai-*.ts`
  and `generate.ts`, behind one function. Replacing the provider means rewriting that
  layer, not the application.
- The **model is configuration** (`OPENAI_MODEL`), with no allow-list and no default.
  OpenAI's documentation lists three current models that support Structured Outputs, of
  different cost and capability; **none was tried**, because no real request has been made.
  Choosing one needs a trial on synthetic reviews, judged on whether answers pass the
  validator and read well.
- No other provider was evaluated, and no cost or quality comparison was made.

## The AI feature and the manager-approval workflow

1. **Generate.** On an employee's page a manager presses **Generate insights**. It needs at
   least two saved reviews. If an insight already exists for exactly those reviews, it is
   shown instead and nothing is sent to OpenAI.
2. **Review the draft.** The manager sees a summary, strengths, improvement areas and
   next-month goals, labelled "AI draft · not approved". Each claim has evidence: open it
   to read the original feedback with the quoted words marked, or the original score.
3. **Edit.** The manager can rewrite any wording and remove an item. They can not change
   what the evidence points at. Invalid wording (a numeric score, a link) is refused with a reason.
4. **Decide.** **Approve** or **Reject**, each behind a confirmation dialog. Approval is
   stamped with the manager and the time by the database. An approved insight is read-only.
   A rejected one is never shown to the employee.
5. **The employee** sees only their own approved insight, labelled "AI-assisted ·
   Manager-approved" with the approval date, and can open each piece of evidence.
6. **If a review changes,** the insight is marked out of date, disappears from the
   employee's page, and can not be approved. The manager generates a new one. Replacing an
   out-of-date draft warns first, and names unsaved edits.

## Known limitations and future improvements

Limitations (honest, not exhaustive):

- **Only two real model runs.** Automated tests use a mock. Two hosted generations succeeded (the 19 December 2026 smoke test and a later run through the live Vercel app).
  A real model may fail the strict evidence rules more often than the mock, may need prompt
  adjustments, and has unknown cost and latency. This is the biggest open risk.
- **Hosted AI generation: limited manual testing only.** The `generate-insight` function is active
  (version 1) with `verify_jwt` enabled and the secrets `OPENAI_API_KEY` and `OPENAI_MODEL`
  configured (model `gpt-6-luna`). A manager-initiated generation succeeded there on
  19 December 2026, and a second ran later through the live Vercel app (both insights are now
  approved; the second run's metadata is not recorded). Repeat runs, output quality, cost and reliability are unmeasured. A hosted demo
  database exists and its JWT signing method was observed (ES256), but Supabase and Vercel
  time limits and actual `maxDuration` behavior, the
  new-style Supabase key variables inside the function, and OpenAI account terms are all
  unverified. The GitHub workflow passes, but it uses only a local stack and mocks, so it verifies nothing about hosted Supabase, Vercel or OpenAI.
- **Hosted app only partly verified.** On 19 December 2026 the *local* app was run against
  the hosted project and manager and employee sign-in through hosted Auth worked. The app
  has since been deployed to Vercel. A second AI generation was run through the live Vercel
  application, and the project owner intentionally approved both resulting insights. That
  second generation's detailed metadata is not recorded, and `maxDuration` behavior has not
  been independently verified under production load. This production testing was manual and
  not exhaustive, and it is separate from the 19 December 2026 smoke-test evidence (see
  [deployment.md](deployment.md#production-ai-workflow-testing)). At the last check the Auth
  site and redirect URLs still pointed at `localhost`.
- **Free-text feedback can hold personal data**, and it is sent to OpenAI as written
  (names and emails are excluded only from the fields the system controls). There is no
  redaction. Any consent or notice requirement is outside what the software does.
- **Two suites are local-only** (the Edge Function runtime tests and the AI browser suite),
  because they need the edge-runtime container, a served function and a mock server.
- **Limited coverage:** the browser suites use Chromium only. Accessibility was checked
  structurally (labels, headings, focus, ids), not with assistive technology.
- **The model's original wording** is kept (`generated_content`) but there is no screen to
  compare it with the manager's edits.
- **Unsaved edits are protected against replacement, not against closing the tab.**
- **Staleness is deliberately blunt:** any change to any review makes the insight stale, even
  one outside the latest 12 months, and a stale mark is permanent. Regenerating costs a run.
- **Cost controls are fixed constants** (a code change to alter them), with no spend
  tracking or alerts: only counts of runs, requests and tokens. A run stuck in "running" is
  only closed by the next request, though the page already shows it as stopped.
- **Any manager can generate for and approve any employee.** There is no assignment of
  employees to managers and no second approver.
- **Out of scope and recorded:** managers can read `generated_content` through the API (no
  screen uses it); times are shown in UTC; English only. (`service_role`'s unused
  `TRUNCATE`, `TRIGGER`, `REFERENCES` and `MAINTAIN` privileges on the core tables were
  revoked by migration `20261221090000`. A read-only catalog check confirmed `service_role` has
  no privileges on `employees`, `performance_reviews` or `review_settings`; default privileges
  still apply to future tables, and the ACL of `public.rls_auto_enable()` was not fully
  assessed. See [deployment.md](deployment.md#service-role-privilege-verification).)

Future improvements, roughly in order of value:

1. Run real generations on synthetic data with two or three candidate models; tune the prompt
   and decide the model, with measured cost and failure rate.
2. Verify the unverified hosted items above (the Edge Function and the Vercel app are
   already deployed; one generation has already run through the Vercel app, so the open items
   are `maxDuration` behavior, timeouts, failure paths and repeated-run quality, cost and
   reliability).
3. Run the two local-only suites in CI (start the edge runtime, serve the function).
4. Optional redaction or a warning when feedback appears to contain an email address or a
   name; a clear in-app notice that feedback goes to OpenAI.
5. A view of original versus edited wording; an edit history.
6. Per-manager assignment, optional two-person approval, and notifications when an insight is approved.
7. Spend visibility (estimated cost from tokens) and alerts; configurable limits through a reviewed settings table.
8. Test with a screen reader and in more browsers.

## Local setup and testing

Needs Node.js 24.15.0 or later (below 25) and Docker.

```bash
npm ci
npx supabase start                  # local stack; migrations and the synthetic seed are applied
cp .env.example .env.local          # fill NEXT_PUBLIC_SUPABASE_URL and ..._PUBLISHABLE_KEY from `npx supabase status`
                                    # optional: DEMO_LOGIN_ENABLED=true and DEMO_PASSWORD=crystal-demo-2026 for the demo buttons
npm run dev                         # http://localhost:3000
```

To try the AI feature locally without any real key:

```bash
cp supabase/functions/.env.example supabase/functions/.env   # placeholders; points at a local mock
npm run functions:serve                                      # the Edge Function, in the edge runtime
```

then start a mocked OpenAI (the browser suite does this itself; to use the app by hand, run
`tests/support/mock-openai-server.ts`, see [supabase/functions/README.md](../supabase/functions/README.md)).
Demo logins and the synthetic data are described in [supabase.md](supabase.md).

Tests: every suite, its command, what it needs and whether CI runs it are in
[testing.md](testing.md).

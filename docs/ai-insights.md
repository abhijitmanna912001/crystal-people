# AI Performance Insights

How the feature works, end to end. For what leaves the system see
[AI data disclosure](ai-data-disclosure.md). For the Edge Function's HTTP contract see
[supabase/functions/README.md](../supabase/functions/README.md), and for the OpenAI
documentation that was checked see
[supabase/functions/_shared/README.md](../supabase/functions/_shared/README.md).

**Status.** Built and tested locally against a **mocked OpenAI** with synthetic data.
A hosted Supabase project (`crystal-people-demo`) exists with the migrations applied and
synthetic demo data loaded. The `generate-insight` Edge Function is **deployed and active**
with `verify_jwt` enabled, and the secret names `OPENAI_API_KEY` and `OPENAI_MODEL` are
configured (model `gpt-6-luna`). **A live hosted generation succeeded on 19 December 2026**
(1 provider request, 1,868 input and 1,264 output tokens, 8,915 ms). That smoke test
produced a draft that was unapproved at the time and that the employee could not see.
Details and limits:
[smoke-test record](deployment.md#hosted-smoke-test-record-19-december-2026). Later, a second
generation was run through the live Vercel app and both insights were approved by the project
owner, so the hosted database now holds two approved synthetic insights
([production testing](deployment.md#production-ai-workflow-testing)). This is not an
evaluation of output quality, cost or reliability, and the page's `maxDuration` behavior on
Vercel was not specifically tested (see
[Known limitations](submission.md#known-limitations-and-future-improvements)). The hosted
database being ready is not the same as the AI feature being deployed or the application
being ready for real data; see [Deployment status](deployment.md#current-status).

## In one paragraph

A manager asks for an insight about one employee. An Edge Function reads that
employee's latest 12 reviews, asks OpenAI for a structured summary (strengths,
improvement areas, next-month goals), checks the answer against strict rules (every
claim must quote or point at a real review), and saves it as a **draft** only the
managers can see. The manager edits the wording, then approves or rejects it. Only an
**approved** insight that still matches the employee's **current** reviews is shown
to the employee. If a review changes afterwards, the insight is marked stale and
disappears from the employee's page until a new one is generated and approved.

## Who can do what

| | Manager | Employee |
|---|---|---|
| Generate an insight | Yes, for any employee, within the limits below | No |
| Read drafts, rejected and superseded insights | Yes | **Never** |
| Edit a draft's wording | Yes (not its evidence) | No |
| Approve or reject a draft | Yes, after an explicit confirmation | No |
| Read an approved insight | Yes | Only **their own**, only if approved, not stale and current |
| See who approved it | Yes (name) | No (date only) |
| See generation counts, tokens, timings, last failure | Yes (counts only, never content) | No |
| Change any review score | Yes, through the review form as always | No. **The AI never does** |

## The lifecycle

```
 Manager clicks "Generate insights"
        │  Server Action generateInsight  (checks session + role + employee visibility)
        ▼
 supabase.functions.invoke("generate-insight", { employeeId })   ← as the manager, no key in Next.js
        ▼
 ┌──────────────────────── Edge Function (Deno) ────────────────────────┐
 │ 1 token valid?  2 caller is a manager?  3 target is a visible employee│
 │ 4 secrets present?  5 ≥ 2 reviews?                                    │
 │ 6 insight for these exact reviews already exists? → return it (no run)│
 │ 7 start_ai_generation: recover dead run / one at a time / cooldown /  │
 │   daily cap — all in ONE database transaction                         │
 │ 8 OpenAI Responses API, strict Structured Outputs, store:false        │
 │ 9 validate (shape, text rules, evidence) — one repair attempt at most │
 │ 10 create_ai_insight_draft: re-checks everything, saves, one transaction │
 └───────────────────────────────────────────────────────────────────────┘
        ▼
 DRAFT  ── manager edits wording ──►  Save draft
   │
   ├── Reject (confirm) ───────────────► REJECTED   (never shown to the employee)
   └── Approve (confirm) ──► database re-checks the hash ──► APPROVED
                                                          │   previous approved → SUPERSEDED
                                                          ▼
                                    employee sees it while it is current
                                                          │
                       a review is added, changed or removed
                                                          ▼
                                       stale_at set → hidden from the employee
                                       (manager sees "out of date", generates again)
```

### Statuses

| Status | Meaning | Who sees it |
|---|---|---|
| `draft` | Generated, waiting for a manager. At most one per employee. | Managers |
| `approved` | A manager approved it. At most one per employee. Read-only. | Managers; the employee if not stale and current |
| `rejected` | A manager rejected a draft. Final. | Managers |
| `superseded` | Replaced by a newer draft or approval. Final. | Managers (history) |

Runs have their own status in `ai_insight_generations`: `running`, `succeeded`,
`failed`. Every legal change is enforced by a database trigger
(`private.guard_insight_update`), so a bug or a forged request in the application can
not make an illegal one.

## Source hashing and staleness

An insight is made from the employee's **latest 12 reviews**. Its **source hash** is
`v1:` plus a SHA-256 of those reviews (per review: month, the three scores and the
feedback text, oldest first). Ids, reviewer and timestamps are left out, so saving a
review without changing it does not change the hash. The hash is computed **only in
SQL** (`private.review_source_hash`), so the Edge Function, the approval guard and the
employee's row policy can not disagree about what "the same reviews" means. It is
stored with the insight when the draft is created and checked against the live reviews
again when the draft is approved.

Staleness is **fail-closed**, in two independent layers:

1. **A trigger marks insights stale.** Any insert, update or delete of one of the
   employee's reviews sets `stale_at` on their draft and approved insights, without
   working out whether the change fell inside the latest 12. `stale_at` is set once and
   never cleared: undoing the change does not bring the old insight back.
2. **The hash is compared at the moment of use.** Approval re-computes the hash inside
   the approving statement's own transaction and refuses (`AI006` stale, `AI002` hash
   mismatch). The employee's row policy compares it on every read. So even a change
   that bypassed the trigger (for example directly in the database) hides the insight
   and blocks approval.

What each side sees:

| Situation | Manager | Employee |
|---|---|---|
| Draft, reviews unchanged | Editable, can be approved | Nothing |
| Draft, a review changed | "AI draft · out of date", Approve disabled, can be rejected or replaced | Nothing |
| Approved, reviews unchanged | Read-only, with approver and date | The insight |
| Approved, a review changed | "Approved · out of date: no longer shown to the employee" | **Nothing** (the neutral message) |
| New draft made while the old approved one is stale | Draft shown | Still nothing, until the draft is approved |

"The previous approved insight stays visible until a new one is approved" holds
across generating, failing and refusing. It stops when a review changes, because the
old insight is then no longer true of the reviews. Nothing generates while the reviews
are unchanged (see the cache below), so a manager can not replace a current approved
insight by accident.

## Evidence validation

Every strength, improvement area and goal carries **1 to 3** evidence references
`{ month, field, quote }`:

- `field` is `feedback`, `output_quality`, `attendance` or `teamwork`.
- A `feedback` reference **must** have a quote, and the quote must be a contiguous
  piece of that month's feedback, 8 to 240 characters (shorter only if it is the whole
  feedback). Both sides are normalised the same way (control and invisible characters
  removed, whitespace collapsed); case and punctuation must match exactly.
- A score reference **must** have a null quote. The score shown to the reader comes from
  the stored review, never from the AI.
- The month must be one the snapshot contained. A repeated reference is refused.

Other content rules: summary at most 700 characters; 2 to 4 strengths, 1 to 4
improvement areas, 2 to 4 goals; plain text only (no markup, links, email addresses,
control characters); **no numeric rating** ("4/5", "scored 3", even "four out of
five"); at most 18,000 bytes in total. The same validator runs in the Edge Function,
in the Server Actions and each time the page shows an insight, because the content comes out of a
database column and is not trusted.

The reader can open every reference on the page and see the original feedback with the
quoted words marked, or the original score. If the source review has since changed, the
manager's page says so; the employee's page treats such an insight as not shared.

## Manager editing, approval and rejection

| Action | What it takes | What the database enforces |
|---|---|---|
| Save draft | Manager session; the edited content passes the shared validator | Content of a **draft** only; evidence unchanged, in order, per item (`AI009`); shape check |
| Approve | Manager session; explicit confirmation (`confirm` must be exactly `true`); optionally the manager's last edits in the same step | Reviews unchanged (`AI006`/`AI002`); approver and time are stamped **by the database** from the session, never from the request; the previous approved insight becomes `superseded` |
| Reject | Manager session; explicit confirmation | Draft only; no approver |
| Anything on a finished insight | n/a | Refused: an approved insight is read-only (`AI008`), no way back from rejected or superseded (`AI007`) |

A manager can rewrite text and **remove** an item (down to the minimum counts). They
can not add, change, move or swap evidence, and there is no control for it. The model's
original output is kept separately in `ai_insight_generations.generated_content` and
is never edited; there is currently no screen to view it.

Each Server Action re-checks the signed-in user and role itself, accepts only
`{ insightId, content?, confirm }`, and ignores any status, approver or timestamp in the
request. Tests replay the real requests as an employee, as a signed-out visitor and
with forged fields (`e2e-ai/security.spec.ts`).

## Cost controls

Defined once, in `supabase/functions/_shared/generation-limits.ts`, and enforced by
the database. Changing a number is a code review, not configuration.

| Control | Rule |
|---|---|
| Cache by source hash | If a **draft or approved**, non-stale insight already exists for exactly these reviews, it is returned and **no model call is made and no run is recorded**. A rejected or superseded insight is never reused. There is no flag to skip this. |
| Cooldown | 60 seconds between the **starts** of two runs for the same employee |
| Daily cap | 30 runs per manager in any rolling 24 hours |
| One at a time | One running run per employee; a second request is told one is in progress |
| Stale-run recovery | A run still "running" after 180 seconds is presumed dead, marked failed (`run_abandoned`) and replaced |
| Minimum history | At least 2 saved reviews |
| Provider limits | 45 s per request, 2 retries on transient errors, one 80 s deadline for the whole request (all attempts, waits and the repair share it), at most 1 repair attempt, `max_output_tokens` 6,000 |

`start_ai_generation` makes these decisions and records the run in **one transaction**,
serialised per employee and per manager with advisory locks, so two simultaneous
requests can not both take the last place of the day. The service role can not insert
runs any other way. The numbers are passed in from the one shared file.

**What counts as an attempt.** Every run the database recorded, whatever happened to it:
saved, refused by the model, failed upstream, saved nothing because a review changed,
or abandoned. Failed runs count because a failed run may already have been billed.
Requests answered *before* a run is recorded (not allowed, too few reviews, cache hit,
one already running, a limit) make no provider call and count for nothing. Retries to
the provider inside one run are one attempt; their number is recorded as
`provider_requests`.

**Operational diagnostics for managers.** `get_ai_generation_status` returns, for
managers only: the newest run for the employee (status, a short failure code, tokens,
latency, requests), whether one is in flight, and the manager's own attempts, tokens
and requests in the last 24 hours. The manager's page shows it under "Generation
usage". It never returns generated content, review text or a prompt.

**What the manager sees.** A live countdown during the cooldown, "Generating…" for a run
in progress (the page checks again every few seconds, and also when it is a revisit), a
fixed sentence for a failed or stopped run, and a warning dialog before an out-of-date
draft is replaced. That dialog names unsaved edits ("They will be lost"), says what the
employee sees meanwhile, and defaults to **Keep editing**. A failed or refused
replacement leaves the draft and the edits untouched.

## OpenAI integration

- **API:** the Responses API (`POST /v1/responses`) with plain `fetch` from the Edge
  Function. No SDK. Checked against the OpenAI documentation on 2026-12-18 (list in
  `_shared/README.md`).
- **Structured Outputs:** `text.format = { type: "json_schema", strict: true, schema }`.
  The schema obeys strict-mode rules (every property required, `additionalProperties:
  false`, nullable as `["string","null"]`, no unsupported keywords), and a test walks it
  to prove it. Strict mode guarantees *shape*, not *truth*, so the shared validator and
  evidence checks run on every answer.
- **Request settings:** `store: false`, no tools, `reasoning.effort: "low"`,
  `max_output_tokens: 6000` (it includes reasoning tokens), a hashed `safety_identifier`.
  No temperature is sent.
- **Model:** the `OPENAI_MODEL` Edge Function secret. The code only checks the name is
  well formed and has no allow-list, because models change. The hosted function is
  configured with `gpt-6-luna`. It accepted these request settings in the hosted
  runs (19 December 2026 and a later production-app run), but **it has not been evaluated
  beyond those two runs**.
- **Where requests can go:** only `https://api.openai.com`, or a plain-HTTP server on
  this machine (the test mock). A mistyped `OPENAI_BASE_URL` can therefore never send the
  key to a third party.
- **Responses are handled, not assumed:** a refusal, an incomplete or filtered reply,
  `failed`/`cancelled` statuses, malformed output, rate limiting (429), timeouts and
  5xx are each mapped to a stable code. Text is read from the `output` items (not the
  SDK-only `output_text`). Unusable output is repaired at most once, by naming the broken
  rules (codes and paths only, never the rejected text).
- **Prompt injection:** the rules are in `instructions`; the reviews are one JSON block in
  the user message that the rules call untrusted data, escaped so it can not close the
  block; no tools exist; the output is schema-locked and validated; and a manager reads
  it before anyone else does. These are layers, none relied on alone.

## Error handling, logging and privacy

- **What the browser sees** is a fixed sentence per outcome (`generation.ts`,
  `editing.ts`). Nothing from OpenAI, the database or an exception is shown as it
  arrived: no provider message, stack trace, id or review text.
- **Edge Function responses** are `{ error, requestId, ... }` or `{ insightId, cached }`:
  never review text, generated content, a prompt or a secret.
- **Edge Function logs** are one JSON line per request with these fields only:
  `requestId`, `outcome`, `httpStatus`, `latencyMs`, `errorCode`, `cached`,
  `generationId`, `providerRequests`, `repaired`, `recoveredRun` and token counts. The
  `LogEvent` type is the whole list. An unexpected error logs only the error's class name.
- **Next.js logs** carry only fixed sentences and, for a database refusal, its short
  error code. No log in `src/features/insights` may carry data (a test checks the source).
- **Database errors** are reduced to their code before they cross a boundary
  (`RestError` holds a status and a code, never a body).
- **Tested end to end:** the AI browser suite generates, fails, caches and refuses,
  then proves the application log and the Edge Function log hold no review text,
  prompt, generated wording, token, key or email (`e2e-ai/security.spec.ts`), and that
  neither the pages nor the production build's static files contain a key or a manager-only name.
- **Privacy of the data itself:** see [AI data disclosure](ai-data-disclosure.md).

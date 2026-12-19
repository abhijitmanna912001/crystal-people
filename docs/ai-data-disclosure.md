# AI data disclosure

**Short version: when a manager asks for an AI insight, that employee's monthly
review feedback (and the three scores) is sent to OpenAI.** Read this page before
using the feature with real people's data, and before telling anyone what happens
to it.

Status of this project: the data flow below is built and tested against a
local mock of OpenAI, with synthetic data. A hosted Supabase demo project exists with
synthetic data only. Its `generate-insight` Edge Function is deployed and ACTIVE (version 1)
with JWT verification (`verify_jwt`) enabled, and the secret names `OPENAI_API_KEY` and
`OPENAI_MODEL` are configured there (names only; values are never recorded in this
repository). **Two live hosted generations have reached OpenAI**, using synthetic reviews only. The first
was the 19 December 2026 smoke test (see the
[smoke-test record](deployment.md#hosted-smoke-test-record-19-december-2026)); it left one
draft that was unapproved at the time. The second was run later through the live Vercel app,
and both insights were then approved by the project owner (see
[production AI workflow testing](deployment.md#production-ai-workflow-testing)). The hosted
database now holds two approved synthetic insights. The app is deployed on Vercel as a
synthetic-data demo. Beyond these runs, this page describes what the code does, not behavior
observed in production.

**No employee notice, employee consent, or organizational approval for sending real
employee data to OpenAI has been obtained, and none is claimed by this project or this
page.** The application must not be used with real employee data until the organization
has made those decisions.

## When data leaves the system

Only when a manager clicks **Generate insights** (or **Generate again**) on an
employee's page. Nothing is sent when a page is viewed, when a review is saved,
when an insight is edited, approved or rejected, or when an employee opens their
dashboard. There is no background or scheduled generation.

The request is made by the Supabase Edge Function `generate-insight`, never by the
browser or by Next.js. The OpenAI key exists only as an Edge Function secret.

## What is sent

For one employee, the latest 12 saved reviews (fewer if there are fewer), each
with only:

| Sent | Notes |
|---|---|
| The month (`YYYY-MM`) | |
| Three scores (output quality, attendance, teamwork), 1 to 5 | |
| The manager's **feedback text** for that month | Up to 1,000 characters per review, with control and invisible characters removed and runs of whitespace collapsed to one space. Otherwise sent as written. |
| Fixed instructions | The same rules text for every request (`PROMPT_VERSION insight-prompt-v1`): what to write, the evidence rules, and that the review text is data and not instructions. It holds no personal data. |
| A list of the months that may be cited | |
| A `safety_identifier` | A one-way hash of the requesting manager's internal id (`m_` plus 32 hex characters of a SHA-256). OpenAI's documentation recommends such an identifier for abuse monitoring. It is not a name or an email and can not be reversed to one without the id. |
| The output schema and settings | JSON schema (strict Structured Outputs), `reasoning.effort: "low"`, `max_output_tokens: 6000`, `store: false`. No tools. |

If the first answer fails the automatic checks, **one** repair request is made. It
repeats the same review data plus a notice that names the rules that were broken
(codes and field paths only). It does not include the rejected answer.

## What is deliberately excluded

Never sent, by construction and checked by tests (`tests/functions`, `e2e-ai`):

- the employee's **name, email address, id, department, job title or start date**;
- the manager's name, email or id (only the hash above);
- the reviewer's id, review ids and timestamps;
- other employees' data, and the employee's login details;
- any insight already generated, any manager edit, any generation record.

The AI is told to refer to the person only as "the employee".

**An important limit.** Feedback is free text written by a manager, and the system
does **not** redact it. If a manager writes a person's name, a colleague's name,
an email address, a health detail or anything else into the feedback, that text is
sent as written. "Names and emails are excluded" is true of the fields the system
controls, not of what is typed into the feedback box. Managers need to know this.

## `store: false`

Every request sets `store: false`. OpenAI's documentation describes `store` as
controlling whether the generated response is saved for later retrieval, and says
the default is to store it. Setting it to `false` is the setting this project uses
to avoid that.

**This page does not claim more than that.** `store: false` is not a guarantee of
zero retention, and it does not promise the data is never processed or kept in some
other way. Other OpenAI policies, agreements or legal obligations (for example
abuse monitoring, or the terms and data controls of the particular OpenAI account
or organization that will be used) may apply independently of this setting. They
have **not** been reviewed or verified here, because the account behind the configured key has not been reviewed. The
organization using this application is responsible for reading OpenAI's current
terms and data-usage documentation for its own account and for deciding whether
sending this data is acceptable (including any notice to employees or consent
that employment law or company policy requires).

## What the AI does and does not do

- **It writes a draft, nothing more.** The result is a *draft* that only the
  manager who requested it can see, until a manager approves it.
- **A manager must approve it.** The manager reads it, may edit the wording (but not
  the evidence it points at), and explicitly confirms approval or rejection. A
  rejected draft is never shown to the employee.
- **It never assigns or changes a score.** The model is instructed not to state a
  score, rating or average. Output that states one is rejected by an automatic
  check, and scores are shown to people only from the stored review, never from the AI.
  Nothing the AI returns is written to the reviews table.
- **Every claim is tied to evidence.** Each strength, improvement area and goal
  cites a month and a field, with a quote for feedback. Quotes are checked to be
  verbatim pieces of that month's feedback. The employee can open each reference
  and read the original review.
- **Employees see only approved, current insights.** An employee can read only
  their **own** insight, only when it is **approved**, **not stale** and still
  matches their **current** reviews. A draft, a rejected insight, a superseded one
  or one that a later review change has made stale is invisible to them. The
  database enforces this, not only the page.

## What is stored, and where

| Data | Where | Who can read it |
|---|---|---|
| The insight text (as edited) and its status | `ai_insights` (Supabase Postgres) | Managers; an employee only their own approved, current one |
| The model's original output | `ai_insight_generations.generated_content` | Managers (through the API; there is no screen for it) |
| Token counts, latency, request count, a short failure code, who requested it and when | `ai_insight_generations` | Managers |
| Who approved it and when | `ai_insights` | Managers see the approver's *name* through a function; the id is not readable through the API by anyone; employees see the approval date only |

The application does not log review text, prompts, generated content, tokens or
keys (see [AI insights](ai-insights.md#error-handling-logging-and-privacy)). What
OpenAI or Supabase log on their side is governed by their own policies.

## Before real use

None of the steps below has been done. They are open, not complete.

1. Decide whether sending review feedback to OpenAI is acceptable for your
   organization, and tell managers and employees what is sent (this page is the
   technical description).
2. Read OpenAI's current data-usage and retention documentation for the account
   you will use, and confirm the terms you need (for example a data processing
   agreement, or an account-level data-control setting). Do not rely on `store: false` alone.
3. Tell managers not to put names of third parties, contact details or sensitive
   personal data into feedback text.
4. Choose and test a model on synthetic data first (see
   [Known limitations](submission.md#known-limitations-and-future-improvements)).

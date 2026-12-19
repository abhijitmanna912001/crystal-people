# Shared insight modules

Pure TypeScript for AI performance insights. It is imported by the Deno Edge
Function and by Next.js (through the `@insight-shared/*` alias
in `tsconfig.json`). Rules for every file here, enforced by
`shared-modules.test.ts`:

- Only web-standard APIs. No `Deno`, `process`, `window`, `console`, `Date`,
  `Math.random`, `fetch()`. The API key, `fetch`, the clock, the sleep function
  and the random source are all passed in by the caller.
- Imports are siblings with an explicit `.ts` extension (Deno requires it).
- No secret name or key shape appears in code. The key is never read here.
- `testing/` holds test-only helpers. No Edge Function imports it, so it is never
  bundled.

Run the tests with `npx vitest run supabase/functions`. All of them use mocked
OpenAI replies and the placeholder key `test-key-not-real`. No real key is needed,
and none is ever read.

## Verified OpenAI documentation (checked 2026-12-18)

`platform.openai.com/docs/...` now redirects (HTTP 301) to `developers.openai.com`.
These are the pages read:

| Topic | URL |
|---|---|
| Structured Outputs guide | https://developers.openai.com/api/docs/guides/structured-outputs |
| Create a response (request and response reference) | https://developers.openai.com/api/reference/resources/responses/methods/create |
| Models overview | https://developers.openai.com/api/docs/models |
| GPT-6.3 Astra | https://developers.openai.com/api/docs/models/gpt-6.3-astra |
| GPT-6.2 Sol | https://developers.openai.com/api/docs/models/gpt-6.2-sol |
| GPT-6 Luna | https://developers.openai.com/api/docs/models/gpt-6-luna |

### What the documentation says, and what we do about it

| Documented | Decision |
|---|---|
| Structured Outputs on the Responses API: `text: { format: { type: "json_schema", name, schema, strict: true } }`. The older `response_format` belongs to Chat Completions. | `openai-request.ts` sends exactly this. A test asserts there is no `response_format` and no `json_object` mode. |
| Strict mode: every property `required`, `additionalProperties: false` on every object, root must be an object (not `anyOf`), at most 10 nesting levels, 5000 properties, 1000 enum values. A nullable value is `type: ["string", "null"]`. `minLength`, `maxLength`, `pattern`, `minItems`, `maxItems` and `enum` are supported (not on fine-tuned models). Unsupported: `allOf`, `not`, `if/then/else`, `dependent*`. An unsupported schema with `strict: true` returns an error. | `insight-schema.test.ts` walks the schema and checks every one of these rules. Our own validator re-checks everything, because strict mode guarantees shape, not truth. |
| Structured Outputs "constrains completed, non-refusal model output". The application "still needs to handle refusals, incomplete responses, and API errors, and validate any business rules that the schema does not express." | `openai-response.ts` and `generate.ts` handle each case. The business rules are in `insight-validate.ts` and `evidence.ts`. |
| Refusal: an `output` message whose `content` part has `type: "refusal"` and a `refusal` string. | Detected, mapped to `model_refusal`, never repaired. The refusal text is discarded. |
| Incomplete: `status: "incomplete"` with `incomplete_details.reason` (`max_output_tokens`, `content_filter`, others). | `response_incomplete` and `content_filtered`. Never repaired. Partial text is never used. |
| `status` is one of `completed`, `failed`, `in_progress`, `cancelled`, `queued`, `incomplete`. `error` is an object with `code` and `message`. | Anything but `completed` with no `error` is `response_failed`. Only the short `code` is kept, never the message. |
| `output_text` on the response is an SDK-only convenience. | We use plain `fetch`, so the text is read from `output[]` message `content[]` parts of type `output_text`. A test proves a decoy `output_text` field is ignored. Reasoning items are skipped. Any other item type (such as a tool call) is malformed. |
| `usage`: `input_tokens`, `output_tokens`, `input_tokens_details.cached_tokens`, `output_tokens_details.reasoning_tokens`. | Parsed into `Usage`, summed across attempts, stored per generation. Missing usage does not fail a reply. |
| `store` defaults to **true** (responses kept for at least 30 days). | `store: false` is always sent. |
| `max_output_tokens`: minimum 16, and it includes reasoning tokens. | Default 6000, so thinking cannot starve the answer. Validated between 16 and 32000. |
| `safety_identifier`: at most 128 characters, "hashing their username or email address" recommended. | Optional, validated as a hashed token. Never a name or email. |
| `reasoning.effort`. `gpt-6.2-sol` rejects `none`. | We send `low`, `medium` or `high` only. Default `low`. |
| Models that list `structured_outputs`: `gpt-6.3-astra` (flagship, "start with" for new projects), `gpt-6.2-sol` (price-performance), `gpt-6-luna` (cost efficiency, high volume). All support the Responses API. | **The model is not chosen in code.** It comes from the `OPENAI_MODEL` Edge Function secret (Task 4). The code checks only that the name is well formed. There is deliberately no allow-list, because models change. For a first local trial, `gpt-6-luna` is the cheapest listed (about $0.10 in and $0.50 out per million tokens). Quality for this task should be judged on real output before choosing. |

Not verified, because it cannot be from here: that a particular account has
access to a particular model, and what the data retention terms are for an
organization. The retention wording ("at least 30 days" when `store` is true)
is why `store: false` is set. `docs/ai-data-disclosure.md` documents that **review feedback is sent to
OpenAI during generation** (month, three scores and feedback text only; no name,
email or other identifier).

## Evidence rules

- Every strength, improvement area and goal has 1 to 3 evidence entries
  `{ month, field, quote }`. `field` is `feedback`, `output_quality`, `attendance`
  or `teamwork`.
- `feedback` evidence **requires** a quote; score-field evidence **requires** a
  null quote. The score itself is shown from the source review, never restated by
  the AI.
- The month must be one of the snapshot's months.
- Agreed normalization, applied to both sides of every quote comparison: remove
  control and invisible characters, then collapse every whitespace run to one
  space and trim. Case, punctuation and accents are compared exactly. This is an
  extension of plain whitespace collapsing: the invisible-character step is what
  keeps the text the model saw identical to the text a quote is checked against.
- A quote must be a contiguous piece of the cleaned feedback, at least 8
  characters long unless it is the whole feedback, at most 240.
- Quotes are exempt from the prose rules (a manager may have written "4/5"), but
  prose may not state a numeric rating, even as a word ("four out of five").
- Edits: managers may rewrite item text or delete items. Evidence must stay
  exactly as generated, in order, per item. `evidencePreserved` (TypeScript) and
  `private.insight_evidence_preserved` (SQL, the enforced one) agree on all 20
  cases in `testing/evidence-cases.ts`. The case list is the contract if either
  side changes.

## Failure codes

`errors.ts` maps every cause to a stable `errorCode` (stored in
`ai_insight_generations.error_code`) and a `publicCode` (`invalid_model_output`
502, `upstream_unavailable` 503, `not_configured` 500). Nothing in a failure ever
contains review text, model output, an upstream message, a header or the key.

## Follow-ups from the first design review, and what became of them
1. **Approval and review-edit concurrency.** Done: two-connection integration tests
   (`tests/integration/insight-concurrency.test.ts`) and API-level races
   (`insight-api-races.test.ts`).
2. **Employee reads must not expose `created_by` or `approved_by`.** Done: column grants hide
   them (and `generation_id`, `source_review_hash`) from everyone; managers get the approver's
   name through `get_ai_insight_provenance`.
3. **`service_role` hardening on `employees` and `performance_reviews`** (it holds
   `TRUNCATE`, `TRIGGER` and `REFERENCES` from default privileges). Done: migration
   `20261221090000_revoke_service_role_table_maintenance_privileges.sql` revokes these
   (and `MAINTAIN`). A read-only hosted catalog check confirmed `service_role` has no privileges
   on `employees`, `performance_reviews` or `review_settings`. Default privileges still grant
   maintenance privileges on future tables, and the ACL of `public.rls_auto_enable()` was not
   fully assessed. See
   [deployment.md](../../../docs/deployment.md#service-role-privilege-verification).
4. **Evidence parity as an automated test.** Done: `tests/integration/evidence-parity.test.ts`
   runs the 20 cases against the SQL function.
5. **Docs.** Done: `docs/ai-insights.md`, `docs/ai-data-disclosure.md`,
   `docs/architecture.md`, `docs/testing.md`, `docs/deployment.md`, `docs/submission.md`.

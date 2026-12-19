# Edge Functions

One function so far: **`generate-insight`**. It turns an employee's saved monthly
reviews into a *draft* AI insight for a manager to edit and approve. It never
approves anything, never changes a review or a score, and never talks to the
browser.

```
supabase/functions/
  _shared/            Pure modules shared with Next.js (schema, validation, prompt,
                      OpenAI client). See _shared/README.md.
  generate-insight/
    index.ts          Entry point. The ONLY file that reads the environment or logs.
    handler.ts        Authorization, generation rules, error mapping. Pure.
    config.ts         Turns environment variables into validated settings.
    supabase-rest.ts  Database and auth calls over plain HTTP (PostgREST, GoTrue).
  .env.example        Template for the local secrets file (placeholders only).
  .env                Your local secrets. Git-ignored. Never committed.
```

## The call

Made by the Next.js **server** (the `generateInsight` Server Action), with the signed-in manager's own JWT. The
browser never calls it, so there are no CORS headers.

```
POST {SUPABASE_URL}/functions/v1/generate-insight
apikey: <publishable key>
Authorization: Bearer <the manager's access token>
Content-Type: application/json

{ "employeeId": "<uuid>" }                      // exactly this one field
```

Success: `201 {"insightId", "cached": false, "requestId"}` for a new draft, or
`200 {"insightId", "cached": true, "requestId"}` when a draft or approved insight
already exists for exactly the same reviews. The body never contains review text
or generated content: read the insight through the normal queries.

### Errors

Every error is `{"error": "<code>", "requestId": "..."}` plus, for 429, a
`reason` and `retryAfterSeconds`. Nothing else: no provider message, no stack
trace, no secret, no review text.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `invalid_request` | Wrong method, content type, size, or body (only `employeeId` is allowed; a `force` flag, for example, is refused) |
| 401 | `unauthenticated` | No token, or the auth server rejects it |
| 403 | `forbidden` | The caller is not a manager, according to the `employees` table |
| 404 | `not_found` | Unknown employee, one the caller can not see, or not an employee (for example a manager). All three look the same |
| 409 | `generation_in_progress` | A run for this employee is already going |
| 409 | `source_changed` | The reviews changed while the model was running; nothing was saved |
| 422 | `insufficient_history` | Fewer than two saved reviews |
| 429 | `rate_limited` | `reason: cooldown` (60 s per employee) or `reason: daily_cap` (30 runs per manager per 24 h) |
| 500 | `not_configured` | A provider secret is missing or invalid, or OpenAI rejected the key |
| 500 | `internal_error` | Anything unexpected |
| 502 | `invalid_model_output` | The model refused, ran out of tokens, or produced output that failed validation twice |
| 503 | `upstream_unavailable` | OpenAI was unreachable, timed out, or kept failing after retries |

### The rules, in order

1. Method, then the bearer token (checked with the auth server, on top of the
   platform's `verify_jwt`).
2. The body: exactly `employeeId` (a UUID). There is no flag to skip the cache.
3. The caller is a **manager**, read from `employees` with the caller's own JWT
   (so RLS applies). Role claims inside the token are never used.
4. The target is an **employee** the caller can see.
5. The provider secrets are present and valid.
6. At least **two** saved reviews; the snapshot holds the latest **12**.
7. Same reviews, same insight: return it (no model call, no run recorded, nothing
   counted). The lookup is `find_reusable_ai_insight`, which compares the source
   hash inside the database (nobody can read that column through the API). It finds
   a draft or approved insight that is not stale. A rejected or superseded one is
   never reused.
8. **Start the run** with one database call, `start_ai_generation`, which in a
   single transaction (serialised per employee and per manager by advisory locks):
   - marks a run that has been "running" for **more than 180 s** as failed
     (`run_abandoned`);
   - answers `in_progress` (409) if another run is going;
   - answers `cooldown` (429, with the seconds to wait) if the newest run for this
     employee, of any status, started less than **60 s** ago;
   - answers `daily_cap` (429) if this manager started **30** runs in the last
     24 hours, failed and abandoned ones included;
   - otherwise records the run.
   The three numbers live in `_shared/generation-limits.ts` (one file, passed to the
   function) and the check and the insert can not be separated, so two requests can
   not both take the last place of the day.
9. The model is called (shared prompt, strict Structured Outputs, `store: false`,
   refusal and incomplete handling, one repair attempt at most).
10. The number of requests made to the provider is recorded on the run
    (`provider_requests`, while it is still running).
11. The draft is saved by `create_ai_insight_draft`, which re-checks the run, the
    roles, the review count and the source hash itself, in one transaction.

### What counts against the limits

An **attempt** is a run the database recorded, whatever happened to it: saved,
refused by the model, failed upstream, saved nothing because a review changed, or
abandoned. Attempts use the cooldown and the daily allowance. A request that is
answered before a run is recorded (not allowed, too few reviews, an insight for the
same reviews already exists, a run already in flight, a limit) makes no provider call
and counts for nothing. Retries to the provider inside one run are one attempt;
their number is kept in `provider_requests`.

### What a manager can see

`get_ai_generation_status(employee)` returns, for managers only: the newest run for
that employee (status, short error code, tokens, latency, provider requests), a run
in flight, and the calling manager's own attempts, tokens and requests in the last 24
hours. It never returns generated content, review text or a prompt.

## Where each secret lives

| Variable | Set by | Where it lives | Read by |
|---|---|---|---|
| `OPENAI_API_KEY` | you | `supabase/functions/.env` locally; hosted: Edge Function secrets | `config.ts` only, handed to the shared OpenAI client |
| `OPENAI_MODEL` | you | same | `config.ts` |
| `OPENAI_BASE_URL` (optional) | you | same | `config.ts`. Only `https://api.openai.com` or a plain-HTTP server on this machine is accepted |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SECRET_KEYS` (legacy: `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) | the Supabase runtime | injected; never copied anywhere | `config.ts`, then `supabase-rest.ts` |

None of them is in Next.js, the browser, Vercel, CI or Git, in any response, or in
any log. The service-role key is used for exactly three things: starting a run
(`start_ai_generation`), updating the run it started (failure and usage numbers), and
`create_ai_insight_draft`. It can no longer insert into the generation log itself. It sits inside one
declaration in `supabase-rest.ts`. `function-modules.test.ts` fails if any of that
changes.

Logs are one JSON line per request with these fields only: `requestId`,
`outcome`, `httpStatus`, `latencyMs`, `errorCode`, `cached`, `generationId`,
`providerRequests`, `repaired`, `recoveredRun` (a dead run was found and stopped), and token counts. The type `LogEvent` in
`handler.ts` is the whole list.

**Review feedback is sent to OpenAI** during generation: month, three scores and
the feedback text, nothing else (no name, email, id, department or title), with
`store: false`. See `_shared/README.md`.

## Running it locally

Needs Docker (or OrbStack) and the local Supabase stack. Nothing here uses a real
OpenAI key or touches a hosted project.

```bash
# 1. The local stack (database, auth, API). Once.
npx supabase start

# 2. Local secrets: copy the template. The placeholders are enough for every test.
cp supabase/functions/.env.example supabase/functions/.env

# 3. Serve the function in the real Supabase edge runtime (Deno). Keep it running.
npm run functions:serve

# 4. In another terminal: the function-level integration tests. They start their own
#    mock OpenAI server on 127.0.0.1:54399 and clean up every row they create.
npm run test:functions
```

`npm test` (and CI) runs the handler, configuration, adapter and guard tests with
mocked ports and a mocked OpenAI. They need no Docker and no secrets. The
integration tests above are local-only and are not part of CI.

To call the function by hand (as the seeded demo manager), the mock server must be
running, for example while `npm run test:functions` is open, or start it yourself
from `tests/support/mock-openai-server.ts` (keep this running in its own terminal; it listens on 127.0.0.1:54399 and stops with Ctrl-C):
```bash
node -e "import('./tests/support/mock-openai-server.ts').then((m) => m.startMockOpenAi())"
```
Then, in another terminal:

```bash
eval "$(node scripts/local-supabase.mjs | sed 's/^/export /')"
TOKEN=$(curl -s -X POST "$NEXT_PUBLIC_SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" -H "Content-Type: application/json" \
  -d '{"email":"marcus.hale@example.com","password":"crystal-demo-2026"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')
curl -s -X POST "$NEXT_PUBLIC_SUPABASE_URL/functions/v1/generate-insight" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"employeeId":"e0000000-0000-4000-8000-000000000001"}'
```

(`crystal-demo-2026` is the public, local-only demo password documented in
`docs/supabase.md`.)

### A real OpenAI call (optional, manual, yours to do)

Nothing in this repository does it. If you choose to try one: put your own key and
a model name in `supabase/functions/.env`, **delete** the `OPENAI_BASE_URL` line,
restart `npm run functions:serve`, and call the function for a synthetic employee.
That sends the synthetic review text to OpenAI. Never do it with real people's
data until the privacy wording in the docs has been reviewed.

### Troubleshooting

| Symptom | Cause |
|---|---|
| `test:functions` says the function is not being served | Start `npm run functions:serve` and wait for "Serving functions on ..." |
| The function answers `500 not_configured` | A secret is missing or malformed. The log line's `errorCode` names which (never the value) |
| `503 upstream_unavailable` from the tests | The container can not reach the mock. `host.docker.internal` works on Docker Desktop and OrbStack; on plain Linux Docker it may not resolve |
| `401` from the platform before the function runs | Missing or malformed JWT. That check is `verify_jwt = true` in `config.toml` |
| `docker logs` shows nothing | The container writes to stderr as well as stdout |

## Hosted deployment
Done for the demo project `crystal-people-demo` (function ACTIVE, `verify_jwt` enabled,
both secret names configured; see
[docs/deployment.md](../../docs/deployment.md#current-status)), but never by this project's
tooling. Deploying means a manual `supabase functions deploy generate-insight` and setting
`OPENAI_API_KEY` and `OPENAI_MODEL` as Edge Function secrets, by the project owner, after reading
[docs/deployment.md](../../docs/deployment.md) (which lists the exact place for each
value and what can only be verified once a hosted project exists) and
[docs/ai-data-disclosure.md](../../docs/ai-data-disclosure.md).

## More
- How the feature works end to end: [docs/ai-insights.md](../../docs/ai-insights.md)
- What is sent to OpenAI: [docs/ai-data-disclosure.md](../../docs/ai-data-disclosure.md)
- The test suites that cover this function: [docs/testing.md](../../docs/testing.md)

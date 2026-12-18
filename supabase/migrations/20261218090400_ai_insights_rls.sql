-- AI insights: grants and Row Level Security policies.
--
-- Access model:
--   * A manager reads every insight and every generation record, and may edit
--     a draft's text and approve or reject it (the guards decide what is legal).
--   * An employee reads ONLY their own insight, and only when it is approved,
--     not stale, and its source hash still equals the hash of their current
--     reviews. Drafts, rejected, superseded and stale insights are never
--     visible to them, and neither is any generation record.
--   * Nobody can insert or delete through the Data API. Drafts are created by
--     public.create_ai_insight_draft, which only the service role can call.
--   * `anon` gets nothing.
--
-- Two independent layers, as in the earlier policy migration: GRANTs decide
-- what a role may attempt, policies decide which rows. Roles always come from
-- public.employees.role through the private helpers, never from the token.
-- Policies call helpers as `(select private.fn())` so Postgres evaluates them
-- once per statement where it can.

-- ---------------------------------------------------------------------------
-- Grants: start from zero for every API role, then grant the minimum.
-- service_role is revoked too: the default privileges give it TRUNCATE,
-- TRIGGER and REFERENCES on new tables, none of which it should hold here.
-- ---------------------------------------------------------------------------
revoke all on table public.ai_insights from anon, authenticated, service_role;
revoke all on table public.ai_insight_generations from anon, authenticated, service_role;

-- Signed-in users: read (rows decided by the policies below). The only column
-- they can ever change is the insight's text and status; everything else, such
-- as the hash, approver and stale_at, has no UPDATE privilege. No INSERT, no
-- DELETE, no TRUNCATE.
grant select on table public.ai_insights to authenticated;
grant update (content, status) on table public.ai_insights to authenticated;
grant select on table public.ai_insight_generations to authenticated;

-- Service role (the Edge Function): it records runs and reads them for the
-- cooldown and daily cap. It can start a run (status and result columns take
-- their defaults), record failure details, and nothing else. It can not write
-- generated_content or insert insights: only create_ai_insight_draft does.
grant select on table public.ai_insight_generations to service_role;
grant insert (employee_id, requested_by) on table public.ai_insight_generations to service_role;
grant update (status, error_code, model, prompt_version, schema_version,
              input_tokens, output_tokens, latency_ms)
  on table public.ai_insight_generations to service_role;

-- Policies, and the guard trigger on approval, call this for the signed-in
-- user. It returns null unless they are a manager or the employee themselves.
grant execute on function private.review_source_hash(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ai_insights
-- ---------------------------------------------------------------------------
create policy ai_insights_select_manager_or_own_approved
  on public.ai_insights
  for select
  to authenticated
  using (
    (select private.is_manager())
    or (
      employee_id = (select private.current_employee_id())
      and status = 'approved'
      and stale_at is null
      -- Fail closed: even if stale_at were somehow missed, an insight whose
      -- reviews have changed stops being visible.
      and source_review_hash = (select private.review_source_hash(employee_id))
    )
  );

-- Managers update; nobody else matches a row. WITH CHECK keeps users from ever
-- writing 'superseded' (the guard refuses it too, and only the table owner can).
create policy ai_insights_update_manager
  on public.ai_insights
  for update
  to authenticated
  using ((select private.is_manager()))
  with check (
    (select private.is_manager())
    and status in ('draft', 'approved', 'rejected')
  );

-- No INSERT policy and no DELETE policy (and no such privileges).

-- ---------------------------------------------------------------------------
-- ai_insight_generations: managers read. The service role bypasses RLS.
-- ---------------------------------------------------------------------------
create policy ai_insight_generations_select_manager
  on public.ai_insight_generations
  for select
  to authenticated
  using ((select private.is_manager()));

-- No write policy for signed-in users, and no write privilege either.

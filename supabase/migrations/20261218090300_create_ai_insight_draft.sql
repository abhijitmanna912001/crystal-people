-- create_ai_insight_draft: the ONLY way a draft insight comes into being.
--
-- Called by the generate-insight Edge Function with the service role, after it
-- has called the model. Managers and employees have no INSERT privilege on
-- ai_insights, so nobody can write a row and call it "AI generated".
--
-- The function trusts nothing the caller says about the employee or the
-- reviews. It takes the employee from the generation row, then re-checks, in
-- one transaction and under a lock on that row:
--   * the run is still 'running';
--   * the requester is a manager and the target is an employee;
--   * the employee has at least two reviews (the latest 12 are counted);
--   * the hash the Edge Function built its prompt from is STILL the hash of the
--     employee's current reviews.
-- If any check fails it raises and NOTHING is saved: the run stays running so
-- the caller can mark it failed. On success it records the model's output on
-- the run, supersedes the employee's previous draft, and inserts the new draft.
-- All of that happens in this one call, so there is no half-saved state.
--
-- Errors are stable machine codes (see the guards migration):
--   AI001 insufficient_history   AI002 source_changed
--   AI003 generation_not_running AI004 invalid_target
--   AI005 forbidden_context
-- A review that changes after this check commits is caught later: the staleness
-- trigger marks the draft, and approval re-checks the hash itself.

create function public.create_ai_insight_draft(
  p_generation_id uuid,
  p_content jsonb,
  p_source_hash text,
  p_model text,
  p_prompt_version text,
  p_schema_version text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_latency_ms integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_generation public.ai_insight_generations%rowtype;
  v_source jsonb;
  v_count integer;
  v_hash text;
  v_first date;
  v_last date;
  v_insight_id uuid;
begin
  -- A user session must never reach this function, even if a grant were ever
  -- widened by mistake. The service role carries no user id.
  if (select auth.uid()) is not null then
    raise exception 'forbidden_context' using errcode = 'AI005';
  end if;

  if p_generation_id is null or p_content is null or p_source_hash is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- Lock the run so two calls for it can not both save a draft.
  select g.* into v_generation
  from public.ai_insight_generations as g
  where g.id = p_generation_id
  for update;

  if not found or v_generation.status <> 'running' then
    raise exception 'generation_not_running' using errcode = 'AI003';
  end if;

  -- Roles are read now, not when the run started.
  if not exists (
    select 1 from public.employees as e
    where e.id = v_generation.requested_by and e.role = 'manager'
  ) or not exists (
    select 1 from public.employees as e
    where e.id = v_generation.employee_id and e.role = 'employee'
  ) then
    raise exception 'invalid_target' using errcode = 'AI004';
  end if;

  -- The current source. Called from this SECURITY DEFINER function, the
  -- invoker-mode builder runs as the owner and reads every review.
  v_source := private.review_source_canonical(v_generation.employee_id);
  v_count := coalesce(jsonb_array_length(v_source), 0);
  if v_count < 2 then
    raise exception 'insufficient_history' using errcode = 'AI001';
  end if;

  v_hash := private.hash_review_source(v_source);
  if v_hash is distinct from p_source_hash then
    raise exception 'source_changed' using errcode = 'AI002';
  end if;

  v_first := ((v_source -> 0 ->> 'month') || '-01')::date;
  v_last := ((v_source -> (v_count - 1) ->> 'month') || '-01')::date;

  -- Record the model's output on the run, once.
  update public.ai_insight_generations as g
  set status = 'succeeded',
      model = p_model,
      prompt_version = p_prompt_version,
      schema_version = p_schema_version,
      input_tokens = p_input_tokens,
      output_tokens = p_output_tokens,
      latency_ms = p_latency_ms,
      generated_content = p_content
  where g.id = p_generation_id;

  -- A newer draft replaces the previous one. Approved insights are untouched
  -- until a manager approves the new draft.
  update public.ai_insights as i
  set status = 'superseded'
  where i.employee_id = v_generation.employee_id
    and i.status = 'draft';

  insert into public.ai_insights (
    employee_id, generation_id, status, content,
    source_review_hash, source_review_count, source_first_month, source_last_month,
    created_by
  ) values (
    v_generation.employee_id, p_generation_id, 'draft', p_content,
    v_hash, v_count, v_first, v_last,
    v_generation.requested_by
  )
  returning id into v_insight_id;

  return v_insight_id;
end;
$$;

-- Service role only. Every other role, including PUBLIC, is refused.
revoke all on function public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)
  to service_role;

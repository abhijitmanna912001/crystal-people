-- AI insights: cost controls and generation status.
--
-- 1. start_ai_generation: starting a run is ONE database transaction that checks
--    the in-flight run (recovering a dead one), the per-employee cooldown and the
--    per-manager daily cap, and then inserts the run. Until now the Edge Function
--    did these as separate reads followed by an insert, so two requests for
--    different employees could both read "29 runs today" and both start. Here the
--    check and the insert can not be split: callers are serialised by advisory
--    locks (employee first, then manager, always in that order, so they can not
--    deadlock). The numbers are passed in by the caller from ONE place in code
--    (_shared/generation-limits.ts) and are validated, so the SQL has no copy of
--    them to drift. Only the service role can call it.
-- 2. provider_requests: how many HTTP requests the run made to the provider
--    (retries and the repair attempt count). Operational data only.
-- 3. get_ai_generation_status: what a manager's page needs to show the state of
--    generation for one employee, and the manager's own usage today. Tokens,
--    counts and latency only. It never returns generated content, review text or
--    a prompt. Managers only, and it uses the database clock.
-- 5. find_reusable_ai_insight: the cache-by-hash lookup, now that the hash column
--    is hidden from the API (the old lookup filtered on it and was refused).
-- 4. get_ai_insight_currency: whether an insight still matches the employee's
--    current reviews (the same comparison the approval guard and the employee
--    policy make), so a manager's page can say so even if nothing marked it stale.
alter table public.ai_insight_generations
  add column provider_requests smallint,
  add constraint ai_insight_generations_provider_requests_range
    check (provider_requests is null or provider_requests between 0 and 20);
comment on column public.ai_insight_generations.provider_requests is
  'HTTP requests made to the AI provider for this run, including retries and the repair attempt. Null when none was recorded.';
-- The service role may record it while the run is still running.
grant update (provider_requests) on table public.ai_insight_generations to service_role;
-- A finished run stays frozen, now including this column.
create or replace function private.guard_generation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owner name;
  v_is_owner boolean;
begin
  select pg_catalog.pg_get_userbyid(c.relowner)
    into v_owner
  from pg_catalog.pg_class as c
  where c.oid = 'public.ai_insight_generations'::regclass;
  v_is_owner := current_user = v_owner;
  if new.id is distinct from old.id
     or new.employee_id is distinct from old.employee_id
     or new.requested_by is distinct from old.requested_by
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable_column' using errcode = 'AI010';
  end if;
  -- A finished run is frozen.
  if old.status <> 'running' then
    if new.status is distinct from old.status then
      raise exception 'invalid_transition' using errcode = 'AI007';
    end if;
    if new.error_code is distinct from old.error_code
       or new.model is distinct from old.model
       or new.prompt_version is distinct from old.prompt_version
       or new.schema_version is distinct from old.schema_version
       or new.input_tokens is distinct from old.input_tokens
       or new.output_tokens is distinct from old.output_tokens
       or new.latency_ms is distinct from old.latency_ms
       or new.provider_requests is distinct from old.provider_requests
       or new.generated_content is distinct from old.generated_content then
      raise exception 'immutable_column' using errcode = 'AI010';
    end if;
    return new;
  end if;
  -- A running run: only the table owner may record the model's output.
  if (new.status = 'succeeded' or new.generated_content is not null) and not v_is_owner then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;
-- ---------------------------------------------------------------------------
-- start_ai_generation
--   outcome: 'started' (run_id set), 'in_progress', 'cooldown' or 'daily_cap'
--   retry_after_seconds: set for 'cooldown'
--   recovered_run_id: a dead run that this call marked failed ('run_abandoned')
-- An invalid target (not a manager asking about an employee) raises AI004 from
-- the insert guard, as before.
-- ---------------------------------------------------------------------------
create function public.start_ai_generation(
  p_employee_id uuid,
  p_requested_by uuid,
  p_cooldown_seconds integer,
  p_daily_cap integer,
  p_stale_seconds integer
)
returns table (outcome text, run_id uuid, retry_after_seconds integer, recovered_run_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_recovered uuid;
  v_last timestamptz;
  v_wait integer;
  v_id uuid;
begin
  if (select auth.uid()) is not null then
    raise exception 'forbidden_context' using errcode = 'AI005';
  end if;
  if p_employee_id is null or p_requested_by is null
     or p_cooldown_seconds is null or p_cooldown_seconds not between 0 and 3600
     or p_daily_cap is null or p_daily_cap not between 1 and 1000
     or p_stale_seconds is null or p_stale_seconds not between 30 and 3600 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- The target is checked first, so a wrong request is refused as such and is
  -- never answered with a state (in progress, cooldown) it should not learn.
  if not exists (select 1 from public.employees as e where e.id = p_requested_by and e.role = 'manager')
     or not exists (select 1 from public.employees as e where e.id = p_employee_id and e.role = 'employee') then
    raise exception 'invalid_target' using errcode = 'AI004';
  end if;

  -- Serialise everyone who could race on the same employee or the same manager.
  perform pg_advisory_xact_lock(hashtextextended('ai_generation:employee:' || p_employee_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('ai_generation:manager:' || p_requested_by::text, 0));

  -- A run that has been "running" too long is dead (the function's wall clock is far shorter).
  update public.ai_insight_generations as g
  set status = 'failed', error_code = 'run_abandoned'
  where g.employee_id = p_employee_id
    and g.status = 'running'
    and g.created_at < v_now - make_interval(secs => p_stale_seconds)
  returning g.id into v_recovered;

  if exists (
    select 1 from public.ai_insight_generations as g
    where g.employee_id = p_employee_id and g.status = 'running'
  ) then
    return query select 'in_progress'::text, null::uuid, null::integer, v_recovered;
    return;
  end if;

  -- Cooldown: from the start of the newest run of any status, failed ones included
  -- (a failed run may already have been billed).
  select max(g.created_at) into v_last
  from public.ai_insight_generations as g
  where g.employee_id = p_employee_id;
  if v_last is not null and v_now < v_last + make_interval(secs => p_cooldown_seconds) then
    v_wait := greatest(1, ceil(extract(epoch from (v_last + make_interval(secs => p_cooldown_seconds) - v_now)))::integer);
    return query select 'cooldown'::text, null::uuid, v_wait, v_recovered;
    return;
  end if;

  -- Daily cap: every run this manager started in the last 24 hours, whatever its outcome.
  if (
    select count(*) from public.ai_insight_generations as g
    where g.requested_by = p_requested_by and g.created_at > v_now - interval '24 hours'
  ) >= p_daily_cap then
    return query select 'daily_cap'::text, null::uuid, null::integer, v_recovered;
    return;
  end if;

  insert into public.ai_insight_generations (employee_id, requested_by)
  values (p_employee_id, p_requested_by)
  returning id into v_id;
  return query select 'started'::text, v_id, null::integer, v_recovered;
end;
$$;
revoke all on function public.start_ai_generation(uuid, uuid, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.start_ai_generation(uuid, uuid, integer, integer, integer) to service_role;
-- The service role starts runs through this function now, so it no longer needs
-- to insert into the table itself.
revoke insert (employee_id, requested_by) on table public.ai_insight_generations from service_role;
-- ---------------------------------------------------------------------------
-- get_ai_generation_status: one row for a manager looking at one employee.
-- ---------------------------------------------------------------------------
create function public.get_ai_generation_status(p_employee_id uuid)
returns table (
  server_now timestamptz,
  last_started_at timestamptz,
  last_status public.insight_generation_status,
  last_error_code text,
  last_input_tokens integer,
  last_output_tokens integer,
  last_latency_ms integer,
  last_provider_requests smallint,
  running_since timestamptz,
  attempts_24h integer,
  input_tokens_24h bigint,
  output_tokens_24h bigint,
  provider_requests_24h bigint,
  failed_24h integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid;
begin
  if not (select private.is_manager()) then
    return;
  end if;
  v_me := (select private.current_employee_id());
  return query
  select
    clock_timestamp(),
    l.created_at, l.status, l.error_code, l.input_tokens, l.output_tokens, l.latency_ms, l.provider_requests,
    (select min(r.created_at) from public.ai_insight_generations as r
       where r.employee_id = p_employee_id and r.status = 'running'),
    u.attempts, u.input_tokens, u.output_tokens, u.requests, u.failed
  from (select 1) as one
  left join lateral (
    select g.* from public.ai_insight_generations as g
    where g.employee_id = p_employee_id
    order by g.created_at desc limit 1
  ) as l on true
  cross join lateral (
    select count(*)::integer as attempts,
           coalesce(sum(g.input_tokens), 0)::bigint as input_tokens,
           coalesce(sum(g.output_tokens), 0)::bigint as output_tokens,
           coalesce(sum(g.provider_requests), 0)::bigint as requests,
           (count(*) filter (where g.status = 'failed'))::integer as failed
    from public.ai_insight_generations as g
    where g.requested_by = v_me and g.created_at > clock_timestamp() - interval '24 hours'
  ) as u;
end;
$$;
revoke all on function public.get_ai_generation_status(uuid) from public, anon;
grant execute on function public.get_ai_generation_status(uuid) to authenticated;
-- ---------------------------------------------------------------------------
-- get_ai_insight_currency: does this insight still match the current reviews?
-- ---------------------------------------------------------------------------
create function public.get_ai_insight_currency(p_insight_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_manager()) then
    return null;
  end if;
  return (
    select i.stale_at is null
           and i.source_review_hash is not distinct from private.review_source_hash(i.employee_id)
    from public.ai_insights as i
    where i.id = p_insight_id
  );
end;
$$;
revoke all on function public.get_ai_insight_currency(uuid) from public, anon;
grant execute on function public.get_ai_insight_currency(uuid) to authenticated;
-- ---------------------------------------------------------------------------
-- find_reusable_ai_insight: the cache lookup, by source hash.
-- The Edge Function asks, as the signed-in manager, whether a draft or approved
-- insight that is not stale already exists for these exact reviews. It used to
-- filter the table on source_review_hash, which nobody can read through the API
-- any more (see hide_internal_columns), so the comparison is made here, where
-- the hash is readable. Managers only; it returns an id and nothing else.
-- ---------------------------------------------------------------------------
create function public.find_reusable_ai_insight(p_employee_id uuid, p_source_hash text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_manager()) then
    return null;
  end if;
  return (
    select i.id
    from public.ai_insights as i
    where i.employee_id = p_employee_id
      and i.source_review_hash = p_source_hash
      and i.stale_at is null
      and i.status in ('draft', 'approved')
    order by i.created_at desc
    limit 1
  );
end;
$$;
revoke all on function public.find_reusable_ai_insight(uuid, text) from public, anon;
grant execute on function public.find_reusable_ai_insight(uuid, text) to authenticated;

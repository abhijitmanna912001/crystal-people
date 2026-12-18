-- AI insights: transition guards.
--
-- Triggers that enforce rules grants, RLS and CHECK constraints can not:
-- which status changes are legal, what may be edited and when, that approval
-- re-verifies the source reviews and stamps who approved, and that the
-- model's original output never changes.
--
-- THE GUARDS TRUST NO CALLER. The same invariants hold for an API user, for the
-- service role and for the database owner. There is no "system mode" switch: a
-- session setting could be set by any caller, so none is used. Only two changes
-- are accepted without a signed-in manager, and both can only HIDE an insight,
-- never expose or alter one:
--   1. stale_at going from null to a timestamp, in an update that changes
--      nothing else (what the review-change trigger does). It is set once and
--      never cleared or moved. No caller identity is involved.
--   2. status moving to 'superseded', only when the statement runs as the table
--      OWNER, i.e. from inside this project's own SECURITY DEFINER functions.
--      API roles (authenticated, anon, service_role) can never do it.
-- Everything else, for every caller, is checked below.
--
-- Error codes. Each message is a stable machine code, never prose:
--   42501  the caller is not allowed (not a signed-in manager, or API role
--          attempting a system-only change)
--   AI001 insufficient_history   AI002 source_changed
--   AI003 generation_not_running AI004 invalid_target
--   AI005 forbidden_context      AI006 insight_stale
--   AI007 invalid_transition     AI008 not_editable
--   AI009 evidence_changed       AI010 immutable_column
-- (AI001-AI005 are raised by create_ai_insight_draft, in the next migration.)

-- ---------------------------------------------------------------------------
-- Evidence is preserved: every section of the new content keeps its items'
-- evidence exactly as it was, in the same order. A manager may rewrite an
-- item's text or remove an item, but can not add, change, drop or move
-- evidence, so each claim still points at the review it was generated from.
-- The new items must be a subsequence of the old items, matched on evidence:
-- that also rejects swapping evidence between items and duplicating an item.
-- Pure: no table access.
-- ---------------------------------------------------------------------------
create function private.insight_evidence_preserved(p_old jsonb, p_new jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_section text;
  v_old jsonb;
  v_new jsonb;
  v_next integer;
  v_j integer;
  v_found boolean;
  i integer;
begin
  foreach v_section in array array['strengths', 'improvementAreas', 'nextMonthGoals'] loop
    v_old := p_old -> v_section;
    v_new := p_new -> v_section;

    if jsonb_typeof(v_new) is distinct from 'array' then
      return false;
    end if;
    if jsonb_typeof(v_old) is distinct from 'array' then
      if jsonb_array_length(v_new) > 0 then
        return false;
      end if;
      continue;
    end if;

    v_next := 0; -- first old item still available to match
    for i in 0 .. jsonb_array_length(v_new) - 1 loop
      v_found := false;
      v_j := v_next;
      while v_j < jsonb_array_length(v_old) loop
        if (v_old -> v_j) -> 'evidence' is not distinct from (v_new -> i) -> 'evidence' then
          v_found := true;
          v_next := v_j + 1;
          exit;
        end if;
        v_j := v_j + 1;
      end loop;
      if not v_found then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- ai_insights: every UPDATE. SECURITY INVOKER on purpose: it runs with the
-- caller's own privileges and identity, never the owner's.
-- ---------------------------------------------------------------------------
create function private.guard_insight_update()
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
  where c.oid = 'public.ai_insights'::regclass;
  v_is_owner := current_user = v_owner;

  -- 1. Identity and provenance never change, for anyone.
  if new.id is distinct from old.id
     or new.employee_id is distinct from old.employee_id
     or new.generation_id is distinct from old.generation_id
     or new.source_review_hash is distinct from old.source_review_hash
     or new.source_review_count is distinct from old.source_review_count
     or new.source_first_month is distinct from old.source_first_month
     or new.source_last_month is distinct from old.source_last_month
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable_column' using errcode = 'AI010';
  end if;

  -- 2. stale_at is set once. Setting it must change nothing else, so this
  --    exception can only ever hide an insight.
  if old.stale_at is not null and new.stale_at is distinct from old.stale_at then
    raise exception 'immutable_column' using errcode = 'AI010';
  end if;
  if old.stale_at is null and new.stale_at is not null then
    if new.status is distinct from old.status
       or new.content is distinct from old.content
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at then
      raise exception 'immutable_column' using errcode = 'AI010';
    end if;
    return new;
  end if;

  -- 3. No status change: the only legal edit is the text of a draft.
  if new.status = old.status then
    if new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at then
      raise exception 'immutable_column' using errcode = 'AI010';
    end if;
    if new.content is distinct from old.content then
      if old.status <> 'draft' then
        raise exception 'not_editable' using errcode = 'AI008';
      end if;
      if not private.insight_evidence_preserved(old.content, new.content) then
        raise exception 'evidence_changed' using errcode = 'AI009';
      end if;
    end if;
    return new;
  end if;

  -- 4. A draft is approved or rejected. Only a signed-in manager may do either.
  if old.status = 'draft' and new.status in ('approved', 'rejected') then
    if (select auth.uid()) is null or not (select private.is_manager()) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if new.content is distinct from old.content
       and not private.insight_evidence_preserved(old.content, new.content) then
      raise exception 'evidence_changed' using errcode = 'AI009';
    end if;

    if new.status = 'rejected' then
      if new.approved_by is not null or new.approved_at is not null then
        raise exception 'immutable_column' using errcode = 'AI010';
      end if;
      return new;
    end if;

    -- Approval. The checks run in THIS statement's transaction, against the
    -- current reviews, so an insight can not be approved over changed data.
    if old.stale_at is not null then
      raise exception 'insight_stale' using errcode = 'AI006';
    end if;
    if private.review_source_hash(old.employee_id) is distinct from old.source_review_hash then
      raise exception 'source_changed' using errcode = 'AI002';
    end if;

    -- Who approved, and when, comes from the session, never from the request.
    new.approved_by := private.current_employee_id();
    new.approved_at := clock_timestamp();
    return new;
  end if;

  -- 5. System superseding. Only code running as the table owner may do it, and
  --    it changes nothing but the status.
  if new.status = 'superseded' and old.status in ('draft', 'approved') then
    if not v_is_owner then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if new.content is distinct from old.content
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at then
      raise exception 'immutable_column' using errcode = 'AI010';
    end if;
    return new;
  end if;

  -- 6. Anything else (approved to rejected, back to draft, out of a final
  --    status, and so on) is not a legal move.
  raise exception 'invalid_transition' using errcode = 'AI007';
end;
$$;

create trigger ai_insights_guard_update
  before update on public.ai_insights
  for each row execute function private.guard_insight_update();

-- ---------------------------------------------------------------------------
-- Approval supersedes the employee's previously approved insight. It runs
-- BEFORE the approved row is written, so the "one approved insight per
-- employee" index never sees two. Trigger names fire alphabetically, so
-- ai_insights_guard_update has already validated the approval by now; if it
-- raised, nothing here runs. SECURITY DEFINER so the update runs as the table
-- owner, the one context the guard accepts for superseding.
-- ---------------------------------------------------------------------------
create function private.supersede_previous_approved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_insights as i
  set status = 'superseded'
  where i.employee_id = new.employee_id
    and i.status = 'approved'
    and i.id <> new.id;
  return new;
end;
$$;

create trigger ai_insights_supersede_previous
  before update on public.ai_insights
  for each row
  when (old.status = 'draft' and new.status = 'approved')
  execute function private.supersede_previous_approved();

-- ---------------------------------------------------------------------------
-- ai_insight_generations: a new run. SECURITY DEFINER only so it can read
-- employees (the service role has no privilege on that table); it reads
-- nothing but two existence checks and returns nothing.
-- ---------------------------------------------------------------------------
create function private.guard_generation_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.employees as e
    where e.id = new.requested_by and e.role = 'manager'
  ) or not exists (
    select 1 from public.employees as e
    where e.id = new.employee_id and e.role = 'employee'
  ) then
    raise exception 'invalid_target' using errcode = 'AI004';
  end if;
  return new;
end;
$$;

create trigger ai_insight_generations_guard_insert
  before insert on public.ai_insight_generations
  for each row execute function private.guard_generation_insert();

-- ---------------------------------------------------------------------------
-- ai_insight_generations: every UPDATE. A run starts as running and ends once,
-- as failed (anyone with the privilege) or succeeded (table owner only: that is
-- create_ai_insight_draft, the one place that writes the model's output). After
-- that nothing changes, so the original output stays exactly as generated.
-- ---------------------------------------------------------------------------
create function private.guard_generation_update()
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

create trigger ai_insight_generations_guard_update
  before update on public.ai_insight_generations
  for each row execute function private.guard_generation_update();

-- ---------------------------------------------------------------------------
-- Trigger functions are never called directly. The pure evidence check is
-- called by the invoker-mode guard, so signed-in users need EXECUTE on it. It
-- reads no table.
-- ---------------------------------------------------------------------------
revoke all on function private.insight_evidence_preserved(jsonb, jsonb) from public, anon;
grant execute on function private.insight_evidence_preserved(jsonb, jsonb) to authenticated;

revoke all on function private.guard_insight_update() from public, anon, authenticated;
revoke all on function private.supersede_previous_approved() from public, anon, authenticated;
revoke all on function private.guard_generation_insert() from public, anon, authenticated;
revoke all on function private.guard_generation_update() from public, anon, authenticated;

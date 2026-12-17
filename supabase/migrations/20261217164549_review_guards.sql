-- Review guards: triggers that enforce rules RLS and CHECK constraints cannot.
--
-- Every function pins search_path to '' and uses fully qualified names, so a
-- caller can not hijack name resolution. They live in the unexposed `private`
-- schema. The two that read other tables are SECURITY DEFINER so they see the
-- real rows whatever RLS policies are added to those tables later.

-- ---------------------------------------------------------------------------
-- updated_at: always set by the database, never trusted from the client.
-- ---------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- clock_timestamp(), not now(): now() is frozen at the start of the
  -- transaction, so a later edit in the same transaction would not advance it.
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger employees_set_updated_at
  before update on public.employees
  for each row execute function private.set_updated_at();

create trigger performance_reviews_set_updated_at
  before update on public.performance_reviews
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- New review: derive the reviewer, check both roles, enforce the review window.
-- ---------------------------------------------------------------------------
create function private.guard_review_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reviewer_id uuid;
  v_target_role public.app_role;
  v_target_start date;
  v_period_start date;
  v_reference_month date;
begin
  -- 1. Reviewer identity.
  if v_uid is not null then
    -- A signed-in user: the reviewer is THEIR employee record. Whatever the
    -- client sent in reviewer_id is overwritten, so it can not be forged.
    v_reviewer_id := private.current_employee_id();
    if v_reviewer_id is null then
      raise exception 'The signed-in user has no employee record and can not create reviews.'
        using errcode = '42501';
    end if;
    new.reviewer_id := v_reviewer_id;
  elsif session_user in ('postgres', 'supabase_admin') then
    -- Trusted database administration (migrations and local seed data), where
    -- there is no signed-in user. The reviewer must be named, and is verified
    -- below. API requests always run as session_user "authenticator", so they
    -- can never take this branch, whatever role claim their token carries.
    v_reviewer_id := new.reviewer_id;
    if v_reviewer_id is null then
      raise exception 'reviewer_id is required when there is no signed-in user.'
        using errcode = '23502';
    end if;
  else
    raise exception 'Reviews can only be created by a signed-in manager.'
      using errcode = '42501';
  end if;

  -- 2. The reviewer must be a manager.
  if not exists (
    select 1
    from public.employees as e
    where e.id = v_reviewer_id
      and e.role = 'manager'
  ) then
    raise exception 'Only a manager can create a review.'
      using errcode = '42501';
  end if;

  -- 3. The reviewed person must be an employee (not a manager).
  select e.role, e.start_month
    into v_target_role, v_target_start
  from public.employees as e
  where e.id = new.employee_id;

  if not found then
    raise exception 'The reviewed employee does not exist.'
      using errcode = '23503';
  end if;
  if v_target_role <> 'employee' then
    raise exception 'Only employees can be reviewed.'
      using errcode = '23514';
  end if;

  -- 4. The month must be inside the employee's review window: from the later
  --    of their start month and the period start, through the reference month.
  select s.period_start, s.reference_month
    into v_period_start, v_reference_month
  from public.review_settings as s;

  if not found then
    raise exception 'review_settings has no row, so the review window is unknown.'
      using errcode = '55000';
  end if;

  if new.review_month < greatest(v_target_start, v_period_start)
     or new.review_month > v_reference_month then
    raise exception 'The review month is outside the allowed review window.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger performance_reviews_guard_insert
  before insert on public.performance_reviews
  for each row execute function private.guard_review_insert();

-- ---------------------------------------------------------------------------
-- Existing review: its identity can never change.
-- Column privileges (added with the RLS policies) are the first line of
-- defence; this trigger holds even for a role with broader privileges.
-- ---------------------------------------------------------------------------
create function private.guard_review_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.employee_id is distinct from old.employee_id
     or new.review_month is distinct from old.review_month
     or new.reviewer_id is distinct from old.reviewer_id
     or new.created_at is distinct from old.created_at then
    raise exception 'A review''s id, employee, month, reviewer and creation time can not change.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger performance_reviews_guard_update
  before update on public.performance_reviews
  for each row execute function private.guard_review_update();

-- ---------------------------------------------------------------------------
-- review_settings: the single row can be edited by an administrator, but it
-- can not be deleted or truncated (a missing row would break the review window).
-- ---------------------------------------------------------------------------
create function private.block_review_settings_removal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The review_settings row can not be deleted.'
    using errcode = '42501';
end;
$$;

create trigger review_settings_block_delete
  before delete on public.review_settings
  for each row execute function private.block_review_settings_removal();

create trigger review_settings_block_truncate
  before truncate on public.review_settings
  for each statement execute function private.block_review_settings_removal();

-- ---------------------------------------------------------------------------
-- Trigger functions are never called directly.
-- ---------------------------------------------------------------------------
revoke all on function private.set_updated_at() from public, anon, authenticated;
revoke all on function private.guard_review_insert() from public, anon, authenticated;
revoke all on function private.guard_review_update() from public, anon, authenticated;
revoke all on function private.block_review_settings_removal() from public, anon, authenticated;

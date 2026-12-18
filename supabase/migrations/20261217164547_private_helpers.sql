-- Private helpers: who is the signed-in user, and are they a manager?
--
-- They live in the `private` schema, which is NOT listed in api.schemas, so the
-- Data API never exposes them. They are SECURITY DEFINER so they can read
-- public.employees regardless of that table's RLS policies (which avoids policy
-- recursion later). Each one pins search_path to '' and uses qualified names.
--
-- The role always comes from public.employees.role, looked up by the verified
-- JWT subject (auth.uid()). It never comes from JWT claims or user metadata.

create schema if not exists private;

-- Only signed-in users may reference objects in the schema (policies call these).
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- The employees.id of the signed-in user, or null when there is no matching
-- employee (including anonymous requests).
create function private.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from public.employees as e
  where e.auth_user_id = (select auth.uid())
$$;

-- True only when the signed-in user's employee record has role 'manager'.
create function private.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employees as e
    where e.auth_user_id = (select auth.uid())
      and e.role = 'manager'
  )
$$;

revoke all on function private.current_employee_id() from public, anon;
revoke all on function private.is_manager() from public, anon;
grant execute on function private.current_employee_id() to authenticated;
grant execute on function private.is_manager() to authenticated;

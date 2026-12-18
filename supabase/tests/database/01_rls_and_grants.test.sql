-- RLS, grants, policies and the private helper schema.
-- Run with: npx supabase test db   (local stack only)
--
-- Catalog checks (what is configured) plus runtime checks as the `anon` role
-- (what is actually enforced). Per-user behaviour is in the files that follow.

create extension if not exists pgtap with schema extensions;

begin;
select plan(44);

-- ---------------------------------------------------------------------------
-- Row Level Security is on for every table in `public`.
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
   from pg_class
   where relnamespace = 'public'::regnamespace
     and relkind in ('r', 'p')
     and not relrowsecurity),
  0,
  'every table in the public schema has RLS enabled'
);
select ok((select relrowsecurity from pg_class where oid = 'public.employees'::regclass),
  'employees: RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.review_settings'::regclass),
  'review_settings: RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.performance_reviews'::regclass),
  'performance_reviews: RLS enabled');

-- ---------------------------------------------------------------------------
-- Table-level privileges: anon has none, authenticated can only SELECT.
-- ---------------------------------------------------------------------------
select table_privs_are('public', 'employees', 'anon', array[]::text[],
  'anon has no privileges on employees');
select table_privs_are('public', 'review_settings', 'anon', array[]::text[],
  'anon has no privileges on review_settings');
select table_privs_are('public', 'performance_reviews', 'anon', array[]::text[],
  'anon has no privileges on performance_reviews');

select table_privs_are('public', 'employees', 'authenticated', array['SELECT'],
  'authenticated can only SELECT from employees (no write, no delete, no truncate)');
select table_privs_are('public', 'review_settings', 'authenticated', array['SELECT'],
  'authenticated can only SELECT from review_settings');
select table_privs_are('public', 'performance_reviews', 'authenticated', array['SELECT'],
  'authenticated has only table-level SELECT on performance_reviews (no table-level write, no delete)');

-- ---------------------------------------------------------------------------
-- Column-level privileges on performance_reviews.
-- ---------------------------------------------------------------------------
select ok(
  (select bool_and(has_column_privilege('authenticated', 'public.performance_reviews', c, 'INSERT'))
   from unnest(array['employee_id', 'review_month', 'output_quality', 'attendance', 'teamwork', 'feedback']) as c),
  'authenticated may INSERT the six content columns');
select ok(
  not (select bool_or(has_column_privilege('authenticated', 'public.performance_reviews', c, 'INSERT'))
       from unnest(array['reviewer_id', 'id', 'created_at', 'updated_at']) as c),
  'authenticated may NOT INSERT reviewer_id, id or timestamps');
select ok(
  (select bool_and(has_column_privilege('authenticated', 'public.performance_reviews', c, 'UPDATE'))
   from unnest(array['output_quality', 'attendance', 'teamwork', 'feedback']) as c),
  'authenticated may UPDATE the scores and feedback');
select ok(
  not (select bool_or(has_column_privilege('authenticated', 'public.performance_reviews', c, 'UPDATE'))
       from unnest(array['employee_id', 'review_month', 'reviewer_id', 'id', 'created_at', 'updated_at']) as c),
  'authenticated may NOT UPDATE identity columns or timestamps');

select ok(not has_any_column_privilege('authenticated', 'public.employees', 'INSERT'),
  'authenticated has no INSERT privilege on any employees column');
select ok(not has_any_column_privilege('authenticated', 'public.employees', 'UPDATE'),
  'authenticated has no UPDATE privilege on any employees column (no self-promotion)');
select ok(not has_any_column_privilege('authenticated', 'public.review_settings', 'INSERT'),
  'authenticated has no INSERT privilege on review_settings');
select ok(not has_any_column_privilege('authenticated', 'public.review_settings', 'UPDATE'),
  'authenticated has no UPDATE privilege on review_settings');
select ok(
  not (select bool_or(has_any_column_privilege('anon', t, p))
       from unnest(array['public.employees', 'public.review_settings', 'public.performance_reviews']) as t,
            unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p),
  'anon has no column-level privilege of any kind');

-- ---------------------------------------------------------------------------
-- The exact set of policies.
-- ---------------------------------------------------------------------------
select policies_are('public', 'employees',
  array['employees_select_own_or_manager'],
  'employees has exactly one policy (SELECT)');
select policies_are('public', 'review_settings',
  array['review_settings_select_authenticated'],
  'review_settings has exactly one policy (SELECT)');
select policies_are('public', 'performance_reviews',
  array['performance_reviews_select_own_or_manager',
        'performance_reviews_insert_manager',
        'performance_reviews_update_manager'],
  'performance_reviews has SELECT, INSERT and UPDATE policies and no DELETE policy');

select policy_roles_are('public', 'employees', 'employees_select_own_or_manager',
  array['authenticated'], 'employees SELECT policy applies to authenticated only');
select policy_roles_are('public', 'review_settings', 'review_settings_select_authenticated',
  array['authenticated'], 'review_settings SELECT policy applies to authenticated only');
select policy_roles_are('public', 'performance_reviews', 'performance_reviews_select_own_or_manager',
  array['authenticated'], 'reviews SELECT policy applies to authenticated only');
select policy_roles_are('public', 'performance_reviews', 'performance_reviews_insert_manager',
  array['authenticated'], 'reviews INSERT policy applies to authenticated only');
select policy_roles_are('public', 'performance_reviews', 'performance_reviews_update_manager',
  array['authenticated'], 'reviews UPDATE policy applies to authenticated only');

-- ---------------------------------------------------------------------------
-- The private schema and its functions.
-- ---------------------------------------------------------------------------
select schema_privs_are('private', 'anon', array[]::text[],
  'anon has no privileges on the private schema');
select schema_privs_are('private', 'authenticated', array['USAGE'],
  'authenticated may only USAGE the private schema (no CREATE)');

select is(
  (select count(*)::int from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and has_function_privilege('anon', p.oid, 'EXECUTE')),
  0,
  'anon can execute no private function');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  array[
    'current_employee_id',
    'hash_review_source',
    'insight_evidence_preserved',
    'is_manager',
    'review_source_canonical',
    'review_source_hash'
  ],
  'authenticated can execute only the read-only helpers and the functions the insight policies, snapshot and guards call (not any trigger function)');
select ok(
  not exists (
    select 1
    from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
    where p.pronamespace = 'private'::regnamespace
      and a.grantee = 0 -- PUBLIC
  ),
  'no private function is executable by PUBLIC');
select is(
  (select count(*)::int from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) ),
  0,
  'every private function pins search_path to an empty path');
select ok(
  (select bool_and(p.prosecdef) from pg_proc p
   where p.pronamespace = 'private'::regnamespace
     and p.proname in ('current_employee_id', 'is_manager', 'guard_review_insert')),
  'the helpers and the insert guard are SECURITY DEFINER');

-- ---------------------------------------------------------------------------
-- Runtime: anonymous access is denied everywhere.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"role":"anon"}';
set local role anon;

select throws_ok($q$select * from public.employees$q$, '42501', null,
  'anon: reading employees is denied');
select throws_ok($q$select * from public.performance_reviews$q$, '42501', null,
  'anon: reading reviews is denied');
select throws_ok($q$select * from public.review_settings$q$, '42501', null,
  'anon: reading review_settings is denied');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('anon@example.com', 'Anon', 'X', 'X', '2026-01-01')$q$,
  '42501', null, 'anon: inserting an employee is denied');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values (gen_random_uuid(), '2026-03-01', 3, 3, 3, 'x')$q$,
  '42501', null, 'anon: inserting a review is denied');
select throws_ok($q$update public.performance_reviews set feedback = 'x'$q$, '42501', null,
  'anon: updating reviews is denied');
select throws_ok($q$select private.is_manager()$q$, '42501', null,
  'anon: calling private.is_manager() is denied');
select throws_ok($q$select private.current_employee_id()$q$, '42501', null,
  'anon: calling private.current_employee_id() is denied');

-- ---------------------------------------------------------------------------
-- Runtime: signed-in users can not call the trigger functions directly.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000ff","role":"authenticated"}';
set local role authenticated;

select throws_ok($q$select private.guard_review_insert()$q$, '42501', null,
  'authenticated: calling the insert guard directly is denied');
select throws_ok($q$select private.set_updated_at()$q$, '42501', null,
  'authenticated: calling set_updated_at directly is denied');

reset role;
select * from finish();
rollback;

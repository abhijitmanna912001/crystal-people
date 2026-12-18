-- service_role privilege hardening on the three core tables.
-- Run with: npx supabase test db   (local stack only)
--
-- The Supabase default privileges give service_role TRUNCATE, REFERENCES,
-- TRIGGER and MAINTAIN on new tables. Nothing needs them on employees,
-- performance_reviews or review_settings, so the migration
-- 20261221090000_revoke_service_role_table_maintenance_privileges removes
-- exactly those four. This file checks that they are gone, that nothing else
-- changed (authenticated grants, column grants, RLS, the service-role
-- functions), and that the signed-in and service-role workflows still work.
--
-- Synthetic fixtures (rolled back at the end):
--   M manager (login)   A employee (login)   B employee (no login)
create extension if not exists pgtap with schema extensions;
begin;
select plan(41);
-- ---- fixtures (as postgres) --------------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}');
insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000003', null, 'pgtap.b@example.com', 'PgTap B', 'Engineering', 'Engineer', '2025-01-01', 'employee');
insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
values ('bbbbbbbb-0000-4000-8000-000000000002', '2026-01-01', 3, 3, 3, 'review for A', 'bbbbbbbb-0000-4000-8000-000000000001');
-- ===========================================================================
-- The four privileges are gone from service_role (catalog)
-- ===========================================================================
select ok(
  not exists (
    select 1
    from unnest(array['public.employees', 'public.performance_reviews', 'public.review_settings']) as t,
         unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) as p
    where has_table_privilege('service_role', t, p)),
  'service_role holds none of TRUNCATE, REFERENCES, TRIGGER, MAINTAIN on the three core tables');
select ok(not has_table_privilege('service_role', 'public.employees', 'TRUNCATE'), 'employees: no TRUNCATE');
select ok(not has_table_privilege('service_role', 'public.employees', 'REFERENCES'), 'employees: no REFERENCES');
select ok(not has_table_privilege('service_role', 'public.employees', 'TRIGGER'), 'employees: no TRIGGER');
select ok(not has_table_privilege('service_role', 'public.employees', 'MAINTAIN'), 'employees: no MAINTAIN');
select ok(not has_table_privilege('service_role', 'public.performance_reviews', 'TRUNCATE'), 'performance_reviews: no TRUNCATE');
select ok(not has_table_privilege('service_role', 'public.performance_reviews', 'REFERENCES'), 'performance_reviews: no REFERENCES');
select ok(not has_table_privilege('service_role', 'public.performance_reviews', 'TRIGGER'), 'performance_reviews: no TRIGGER');
select ok(not has_table_privilege('service_role', 'public.performance_reviews', 'MAINTAIN'), 'performance_reviews: no MAINTAIN');
select ok(not has_table_privilege('service_role', 'public.review_settings', 'TRUNCATE'), 'review_settings: no TRUNCATE');
select ok(not has_table_privilege('service_role', 'public.review_settings', 'REFERENCES'), 'review_settings: no REFERENCES');
select ok(not has_table_privilege('service_role', 'public.review_settings', 'TRIGGER'), 'review_settings: no TRIGGER');
select ok(not has_table_privilege('service_role', 'public.review_settings', 'MAINTAIN'), 'review_settings: no MAINTAIN');
-- The revoke was scoped: service_role holds nothing at all on these tables,
-- at table or column level (it never had SELECT, INSERT, UPDATE or DELETE here).
select table_privs_are('public', 'employees', 'service_role', array[]::text[], 'service_role has no table privileges on employees');
select table_privs_are('public', 'performance_reviews', 'service_role', array[]::text[], 'service_role has no table privileges on performance_reviews');
select table_privs_are('public', 'review_settings', 'service_role', array[]::text[], 'service_role has no table privileges on review_settings');
select ok(
  not exists (
    select 1
    from unnest(array['public.employees', 'public.performance_reviews', 'public.review_settings']) as t,
         unnest(array['SELECT', 'INSERT', 'UPDATE']) as p
    where has_any_column_privilege('service_role', t, p)),
  'service_role has no column privileges on the three core tables either');
-- ===========================================================================
-- Everything else is intact (catalog)
-- ===========================================================================
select table_privs_are('public', 'employees', 'authenticated', array['SELECT'], 'authenticated still has SELECT only on employees');
select table_privs_are('public', 'review_settings', 'authenticated', array['SELECT'], 'authenticated still has SELECT only on review_settings');
select table_privs_are('public', 'performance_reviews', 'authenticated', array['SELECT'], 'authenticated still has SELECT only on performance_reviews');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.performance_reviews'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.performance_reviews', a.attname, 'INSERT')),
  array['attendance', 'employee_id', 'feedback', 'output_quality', 'review_month', 'teamwork'],
  'authenticated keeps its INSERT column grants on performance_reviews');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.performance_reviews'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.performance_reviews', a.attname, 'UPDATE')),
  array['attendance', 'feedback', 'output_quality', 'teamwork'],
  'authenticated keeps its UPDATE column grants on performance_reviews');
select table_privs_are('public', 'employees', 'anon', array[]::text[], 'anon still has nothing on employees');
select table_privs_are('public', 'review_settings', 'anon', array[]::text[], 'anon still has nothing on review_settings');
select table_privs_are('public', 'performance_reviews', 'anon', array[]::text[], 'anon still has nothing on performance_reviews');
select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in ('public.employees'::regclass, 'public.performance_reviews'::regclass, 'public.review_settings'::regclass)),
  'RLS is still enabled on the three core tables');
select ok(
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('employees', 'performance_reviews', 'review_settings')) >= 3,
  'the row policies on the three core tables are still in place');
select table_privs_are('public', 'ai_insights', 'service_role', array[]::text[], 'service_role is unchanged on ai_insights');
select table_privs_are('public', 'ai_insight_generations', 'service_role', array['SELECT'], 'service_role is unchanged on ai_insight_generations');
select ok(
  has_function_privilege('service_role', 'public.start_ai_generation(uuid, uuid, integer, integer, integer)', 'EXECUTE'),
  'service_role can still execute start_ai_generation');
select ok(
  has_function_privilege('service_role',
    'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)', 'EXECUTE'),
  'service_role can still execute create_ai_insight_draft');
-- ===========================================================================
-- Runtime: service_role
-- ===========================================================================
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select throws_ok($q$truncate public.employees$q$, '42501', null, 'service_role can not truncate employees');
select throws_ok($q$truncate public.performance_reviews$q$, '42501', null, 'service_role can not truncate performance_reviews');
select throws_ok($q$truncate public.review_settings$q$, '42501', null, 'service_role can not truncate review_settings');
select throws_ok($q$select 1 from public.employees$q$, '42501', null,
  'service_role still has no direct read of employees (the Edge Function reads them as the signed-in user)');
select results_eq(
  $q$select outcome from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  $q$values ('started'::text)$q$,
  'service_role can still start a generation run through the SECURITY DEFINER function');
reset role;
-- ===========================================================================
-- Runtime: signed-in manager and employee
-- ===========================================================================
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.employees where id::text like 'bbbbbbbb-%'), 3, 'a manager still reads every employee');
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-02-01', 4, 4, 4, 'a new review')$q$,
  'a manager can still write a review (the trigger sets the reviewer)');
reset role;
select is(
  (select reviewer_id from public.performance_reviews where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003'),
  'bbbbbbbb-0000-4000-8000-000000000001'::uuid,
  'and the reviewer was derived from the session');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.performance_reviews where employee_id::text like 'bbbbbbbb-%'), 1,
  'an employee still sees only their own reviews');
select throws_ok($q$truncate public.performance_reviews$q$, '42501', null, 'an employee can not truncate reviews');
reset role;
select * from finish();
rollback;

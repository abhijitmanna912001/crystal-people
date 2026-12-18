-- AI insights, part 1: tables, constraints, the source-review hash, the review
-- snapshot and review-change staleness.
-- Run with: npx supabase test db   (local stack only)
--
-- Grants, RLS policies, the transition guards and create_ai_insight_draft are
-- tested in 06, 07 and 08. This file covers the structure underneath them.
-- Most statements run as `postgres` (which bypasses RLS) so the constraint or
-- trigger under test is the only thing that can stop them.
--
-- Synthetic fixture people (rolled back at the end):
--   M manager with a login            A, B employees with logins, with insights
--   C employee with an insight (deleted at the end to test the cascade)
--   H employee for hash tests          E employee with exactly one review
--   L employee with 14 reviews         N employee with no reviews
--   NOREC signed-in user with no employees row

create extension if not exists pgtap with schema extensions;

begin;
select plan(90);

-- ---- fixtures --------------------------------------------------------------
-- A 24-month window, so L can hold more than 12 reviews. Rolled back.
insert into public.review_settings (period_start, reference_month)
values ('2025-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.b@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.norecord@example.com', '{}', '{}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000004', 'pgtap.b@example.com', 'PgTap B', 'Design', 'Designer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000005', null, 'pgtap.c@example.com', 'PgTap C', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000008', null, 'pgtap.e@example.com', 'PgTap E', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000009', null, 'pgtap.l@example.com', 'PgTap L', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-00000000000a', null, 'pgtap.n@example.com', 'PgTap N', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-00000000000b', null, 'pgtap.h@example.com', 'PgTap H', 'Finance', 'Analyst', '2025-01-01', 'employee');

-- Reviews, written by the manager.
--   A: 2026-01..03   B: 2026-01..02   C: 2026-01..02   H: 2026-01..03
--   E: 2026-01 only  L: 14 months from 2025-01   N: none
insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select e.employee_id, m.review_month, 3, 3, 3, e.label || ' review ' || to_char(m.review_month, 'YYYY-MM'),
       'bbbbbbbb-0000-4000-8000-000000000001'
from (values
  ('bbbbbbbb-0000-4000-8000-000000000003'::uuid, 'A', 3),
  ('bbbbbbbb-0000-4000-8000-000000000004'::uuid, 'B', 2),
  ('bbbbbbbb-0000-4000-8000-000000000005'::uuid, 'C', 2),
  ('bbbbbbbb-0000-4000-8000-00000000000b'::uuid, 'H', 3),
  ('bbbbbbbb-0000-4000-8000-000000000008'::uuid, 'E', 1)
) as e (employee_id, label, months)
cross join lateral (
  select (date '2026-01-01' + ((g - 1) || ' month')::interval)::date as review_month
  from generate_series(1, e.months) as g
) as m;

insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select 'bbbbbbbb-0000-4000-8000-000000000009', (date '2025-01-01' + (g || ' month')::interval)::date,
       3, 3, 3, 'L review ' || g, 'bbbbbbbb-0000-4000-8000-000000000001'
from generate_series(0, 13) as g;

-- E's single review has fixed text so its hash can be written out by hand below.
update public.performance_reviews
set feedback = 'x'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000008';

-- Twenty succeeded runs to hang insights on. A has g01-g12, B g13-g16, C g17-g18.
insert into public.ai_insight_generations
  (id, employee_id, requested_by, status, model, generated_content)
select ('dddddddd-0000-4000-8000-0000000000' || lpad(to_hex(n), 2, '0'))::uuid,
       case when n <= 12 then 'bbbbbbbb-0000-4000-8000-000000000003'::uuid
            when n <= 16 then 'bbbbbbbb-0000-4000-8000-000000000004'::uuid
            else 'bbbbbbbb-0000-4000-8000-000000000005'::uuid end,
       'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'
from generate_series(1, 18) as n;

-- ---------------------------------------------------------------------------
-- RLS on, and nothing for anon.
-- ---------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.ai_insights'::regclass),
  'ai_insights: RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_insight_generations'::regclass),
  'ai_insight_generations: RLS enabled');

select table_privs_are('public', 'ai_insights', 'anon', array[]::text[],
  'anon has no privileges on ai_insights');
select table_privs_are('public', 'ai_insight_generations', 'anon', array[]::text[],
  'anon has no privileges on ai_insight_generations');
-- (Task 2 grants signed-in users SELECT, and UPDATE on two columns. The exact
-- grants, policies and write denials are tested in 06_ai_insights_access.)
select table_privs_are('public', 'ai_insights', 'authenticated', array[]::text[],
  'authenticated has no table-level privilege on ai_insights (SELECT is granted per column, see 09)');
select table_privs_are('public', 'ai_insight_generations', 'authenticated', array['SELECT'],
  'authenticated has only table-level SELECT on ai_insight_generations');

select ok(
  not (select bool_or(has_any_column_privilege('anon', t, p))
       from unnest(array['public.ai_insights', 'public.ai_insight_generations']) as t,
            unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as p),
  'anon has no column-level privilege of any kind on either table');

select enum_has_labels('public', 'insight_status',
  array['draft', 'approved', 'rejected', 'superseded'], 'insight_status has the four statuses');
select enum_has_labels('public', 'insight_generation_status',
  array['running', 'succeeded', 'failed'], 'insight_generation_status has the three statuses');

-- ---------------------------------------------------------------------------
-- Functions: who may execute what, search_path, security mode, triggers.
-- ---------------------------------------------------------------------------
select ok(
  not (select bool_or(has_function_privilege('anon', f, 'EXECUTE'))
       from unnest(array[
         'private.review_source_canonical(uuid)',
         'private.hash_review_source(jsonb)',
         'private.review_source_hash(uuid)',
         'private.mark_insights_stale()',
         'public.get_review_snapshot(uuid)'
       ]) as f),
  'anon can execute none of the insight functions');
select ok(has_function_privilege('authenticated', 'public.get_review_snapshot(uuid)', 'EXECUTE'),
  'authenticated can execute get_review_snapshot');
select ok(
  has_function_privilege('authenticated', 'private.review_source_canonical(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'private.hash_review_source(jsonb)', 'EXECUTE'),
  'authenticated can execute the two functions the snapshot calls');
select ok(has_function_privilege('authenticated', 'private.review_source_hash(uuid)', 'EXECUTE'),
  'authenticated can execute review_source_hash (the employee policy and the approval guard call it)');
select ok(not has_function_privilege('authenticated', 'private.mark_insights_stale()', 'EXECUTE'),
  'authenticated can not execute the staleness trigger function');
select is(
  (select count(*)::int from pg_proc p
   where p.oid in (
       'private.review_source_canonical(uuid)'::regprocedure,
       'private.hash_review_source(jsonb)'::regprocedure,
       'private.review_source_hash(uuid)'::regprocedure,
       'private.mark_insights_stale()'::regprocedure,
       'public.get_review_snapshot(uuid)'::regprocedure)
     and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))),
  0,
  'every insight function pins search_path to an empty path');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.prosecdef
     and p.oid in (
       'private.review_source_canonical(uuid)'::regprocedure,
       'private.hash_review_source(jsonb)'::regprocedure,
       'private.review_source_hash(uuid)'::regprocedure,
       'private.mark_insights_stale()'::regprocedure,
       'public.get_review_snapshot(uuid)'::regprocedure)),
  array['mark_insights_stale', 'review_source_hash'],
  'only review_source_hash and the staleness trigger are SECURITY DEFINER');
select has_trigger('public', 'performance_reviews', 'performance_reviews_mark_insights_stale',
  'performance_reviews has the staleness trigger');
select has_trigger('public', 'ai_insights', 'ai_insights_set_updated_at',
  'ai_insights has the updated_at trigger');

-- ---------------------------------------------------------------------------
-- ai_insight_generations constraints
-- ---------------------------------------------------------------------------
select lives_ok(
  $q$insert into public.ai_insight_generations (id, employee_id, requested_by)
     values ('dddddddd-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'a new run starts as running');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23505', null, 'a second running run for the same employee is rejected');
select lives_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'a running run for a different employee is allowed');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, error_code)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'running', 'upstream_unavailable')$q$,
  '23514', null, 'a running run can not carry an error code');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, model)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real')$q$,
  '23514', null, 'a succeeded run without output is rejected');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed')$q$,
  '23514', null, 'a failed run without an error code is rejected');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, generated_content)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'invalid_model_output', '{}')$q$,
  '23514', null, 'a failed run can not carry generated content');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, error_code)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'Not A Code')$q$,
  '23514', null, 'an error code must be a short snake_case machine code');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, input_tokens)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'rate_limited', -1)$q$,
  '23514', null, 'negative token counts are rejected');
select lives_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, latency_ms)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'upstream_unavailable', 1200)$q$,
  'a failed run with a code is valid, and does not count as running');
select lives_ok(
  $q$update public.ai_insight_generations
     set status = 'succeeded', model = 'test-model-not-real',
         generated_content = '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'
     where id = 'dddddddd-0000-4000-8000-0000000000f1'$q$,
  'a running run can finish as succeeded');

-- ---------------------------------------------------------------------------
-- ai_insights constraints. `g01`.. are the succeeded runs created above.
-- ---------------------------------------------------------------------------
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'sha256:abc', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a malformed source hash is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'fewer than two source reviews is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 13, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'more than twelve source reviews is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-15', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a source month that is not the first of a month is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-03-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'the first source month must be before the last');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001', 'approved',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'an approved insight must name an approver and a time');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'content missing a section is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[],"score":5}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'content with an extra key (such as a score) is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '{"summary":7,"strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'content with a non-text summary is rejected');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
       '[]',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'content that is not an object is rejected');
select throws_ok(
  format($q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
            values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001',
              jsonb_build_object('summary', %L, 'strengths', '[]'::jsonb, 'improvementAreas', '[]'::jsonb, 'nextMonthGoals', '[]'::jsonb),
              'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
         repeat('x', 20001)),
  '23514', null, 'content over the size cap is rejected');

-- The rows the rest of the file works with.
select lives_ok(
  $q$insert into public.ai_insights (id, employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001', 'draft',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'a valid draft insight can be created');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000002', 'draft',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23505', null, 'a second draft for the same employee is rejected');
select lives_ok(
  $q$insert into public.ai_insights (id, employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by, approved_by, approved_at)
     values ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000003', 'approved',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001',
       'bbbbbbbb-0000-4000-8000-000000000001', now())$q$,
  'an approved insight with an approver can be created alongside the draft');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by, approved_by, approved_at)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000004', 'approved',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001',
       'bbbbbbbb-0000-4000-8000-000000000001', now())$q$,
  '23505', null, 'a second approved insight for the same employee is rejected');
select lives_ok(
  $q$insert into public.ai_insights (id, employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values
       ('eeeeeeee-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000005', 'rejected',
        '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
        'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001'),
       ('eeeeeeee-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000006', 'rejected',
        '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
        'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001'),
       ('eeeeeeee-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000007', 'superseded',
        '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
        'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'rejected and superseded history rows may repeat');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000004', 'dddddddd-0000-4000-8000-000000000001', 'draft',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23505', null, 'one generation produces at most one insight');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000004', gen_random_uuid(), 'draft',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 3, '2026-01-01', '2026-03-01', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23503', null, 'an insight must point at a real generation');

-- B and C get a draft and an approved insight (B) and a draft (C).
insert into public.ai_insights (id, employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by, approved_by, approved_at) values
  ('eeeeeeee-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000004', 'dddddddd-0000-4000-8000-00000000000d', 'draft',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
   'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01', 'bbbbbbbb-0000-4000-8000-000000000001', null, null),
  ('eeeeeeee-0000-4000-8000-000000000012', 'bbbbbbbb-0000-4000-8000-000000000004', 'dddddddd-0000-4000-8000-00000000000e', 'approved',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
   'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01', 'bbbbbbbb-0000-4000-8000-000000000001',
   'bbbbbbbb-0000-4000-8000-000000000001', now()),
  ('eeeeeeee-0000-4000-8000-000000000021', 'bbbbbbbb-0000-4000-8000-000000000005', 'dddddddd-0000-4000-8000-000000000011', 'draft',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
   'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01', 'bbbbbbbb-0000-4000-8000-000000000001', null, null);

select ok(
  (select i.updated_at is not null and i.stale_at is null from public.ai_insights as i
   where i.id = 'eeeeeeee-0000-4000-8000-000000000001'),
  'a new insight starts with no stale_at');
select lives_ok(
  $q$update public.ai_insights set content = '{"summary":"edited","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'
     where id = 'eeeeeeee-0000-4000-8000-000000000001'$q$,
  'an insight''s content can be updated by the database owner');
select ok(
  (select i.updated_at > i.created_at from public.ai_insights as i
   where i.id = 'eeeeeeee-0000-4000-8000-000000000001'),
  'updated_at is advanced by the database on update');

-- ---------------------------------------------------------------------------
-- The source-review hash (employees H, E, L, N have no insights).
-- ---------------------------------------------------------------------------
select matches(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), '^v1:[0-9a-f]{64}$',
  'the hash has the form v1: plus 64 hex characters');

do $$ begin
  perform set_config('test.h0', private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), true);
end $$;

update public.performance_reviews set feedback = 'H changed feedback'
where employee_id = 'bbbbbbbb-0000-4000-8000-00000000000b' and review_month = '2026-02-01';
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), current_setting('test.h0'),
  'changing a review''s feedback changes the hash');

update public.performance_reviews set feedback = 'H review 2026-02'
where employee_id = 'bbbbbbbb-0000-4000-8000-00000000000b' and review_month = '2026-02-01';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), current_setting('test.h0'),
  'restoring the feedback restores the same hash (deterministic, ignores updated_at)');

update public.performance_reviews set teamwork = 4
where employee_id = 'bbbbbbbb-0000-4000-8000-00000000000b' and review_month = '2026-03-01';
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), current_setting('test.h0'),
  'changing a score changes the hash');
update public.performance_reviews set teamwork = 3
where employee_id = 'bbbbbbbb-0000-4000-8000-00000000000b' and review_month = '2026-03-01';

insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
values ('bbbbbbbb-0000-4000-8000-00000000000b', '2026-04-01', 3, 3, 3, 'H review 2026-04', 'bbbbbbbb-0000-4000-8000-000000000001');
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), current_setting('test.h0'),
  'adding a review changes the hash');

do $$ begin
  perform set_config('test.h1', private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), true);
end $$;
update public.performance_reviews set feedback = 'E other feedback', output_quality = 5
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000008';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), current_setting('test.h1'),
  'changing another employee''s review does not change this hash');
update public.performance_reviews set feedback = 'x', output_quality = 3
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000008';

select is(
  private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000008'),
  'v1:' || encode(sha256(convert_to(
    '[{"month": "2026-01", "feedback": "x", "teamwork": 3, "attendance": 3, "output_quality": 3}]', 'UTF8')), 'hex'),
  'the hash is the sha256 of the documented canonical text (month, feedback, scores only)');
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000a'), null,
  'an employee with no reviews has no hash');

-- L has 14 reviews (2025-01 .. 2026-02): only the latest 12 (2025-03 on) count.
select is(jsonb_array_length(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-000000000009') -> 'reviews'), 12,
  'the snapshot holds at most the latest 12 reviews');
select is(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-000000000009') -> 'reviews' -> 0 ->> 'month', '2025-03',
  'for 14 reviews the snapshot starts at the third month');

do $$ begin
  perform set_config('test.l0', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000009'), true);
end $$;
update public.performance_reviews set feedback = 'oldest review edited'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000009' and review_month = '2025-01-01';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000009'), current_setting('test.l0'),
  'editing a review older than the latest 12 does not change the hash');
update public.performance_reviews set feedback = 'oldest counted review edited'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000009' and review_month = '2025-03-01';
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000009'), current_setting('test.l0'),
  'editing the oldest review inside the latest 12 changes the hash');

-- ---------------------------------------------------------------------------
-- get_review_snapshot
-- ---------------------------------------------------------------------------
select is(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') ->> 'hash',
  private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'),
  'the snapshot hash is the current hash');
select is(
  private.hash_review_source(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') -> 'reviews'),
  public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') ->> 'hash',
  'the snapshot hash is the hash of the snapshot''s own reviews');
select is(
  (select array_agg(r ->> 'month' order by ord)
   from jsonb_array_elements(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') -> 'reviews')
     with ordinality as t (r, ord)),
  array['2026-01', '2026-02', '2026-03', '2026-04'],
  'the snapshot lists reviews oldest month first');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(
     public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') -> 'reviews' -> 0) as k),
  array['attendance', 'feedback', 'month', 'output_quality', 'teamwork'],
  'a snapshot review carries only month, scores and feedback (no ids, names or emails)');
select is(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000a'),
  '{"hash": null, "reviews": []}'::jsonb,
  'an employee with no reviews has a null hash and an empty review list');

-- ---------------------------------------------------------------------------
-- Staleness. Every insight starts fresh.
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.ai_insights where stale_at is not null), 0,
  'no insight is stale before any review changes');

-- A save that changes nothing does not mark anything.
update public.performance_reviews set feedback = feedback
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000004';
select is((select count(*)::int from public.ai_insights where stale_at is not null), 0,
  'a review update that changes nothing marks no insight');

-- A real change to A's review marks A's draft and approved insights only.
update public.performance_reviews set attendance = 5
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003' and review_month = '2026-02-01';
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003'
     and status in ('draft', 'approved') and stale_at is not null),
  2, 'changing a review marks that employee''s draft and approved insights stale');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003'
     and status in ('rejected', 'superseded') and stale_at is not null),
  0, 'rejected and superseded insights are history and are not marked');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id <> 'bbbbbbbb-0000-4000-8000-000000000003' and stale_at is not null),
  0, 'another employee''s insights are not marked');
select is(
  (select array_agg(status::text order by status::text) from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003' and stale_at is not null),
  array['approved', 'draft'],
  'marking an insight stale does not change its status');

-- stale_at is set once and never cleared or moved, even if the change is undone.
do $$ begin
  perform set_config('test.stale_a',
    (select stale_at::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000001'), true);
end $$;
update public.performance_reviews set attendance = 3
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003' and review_month = '2026-02-01';
select is(
  (select stale_at::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000001'),
  current_setting('test.stale_a'),
  'undoing the change does not clear or move stale_at');

-- A new review marks B's insights.
insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
values ('bbbbbbbb-0000-4000-8000-000000000004', '2026-03-01', 3, 3, 3, 'B review 2026-03', 'bbbbbbbb-0000-4000-8000-000000000001');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000004' and stale_at is not null),
  2, 'adding a review marks that employee''s draft and approved insights stale');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and stale_at is not null),
  0, 'C is still fresh before one of C''s reviews is removed');

-- Removing a review marks C's insight.
delete from public.performance_reviews
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-02-01';
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and stale_at is not null),
  1, 'removing a review marks that employee''s insight stale');

-- Deleting an employee removes their insights and runs with the trigger in play.
select lives_ok(
  $q$delete from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000005'$q$,
  'deleting an employee with insights and reviews succeeds');
select is(
  (select (select count(*)::int from public.ai_insights where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005')
        + (select count(*)::int from public.ai_insight_generations where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005')),
  0, 'deleting an employee removes their insights and generation log');

-- ---------------------------------------------------------------------------
-- Who may ask for a hash. Run as postgres with the JWT claims a request would
-- carry, so the access rule inside review_source_hash is what answers.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null,
  'an employee asking for another employee''s hash gets null');
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000004'), null,
  'an employee can get their own hash');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select isnt(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000004'), null,
  'a manager can get any employee''s hash');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null,
  'a signed-in user with no employee record gets null');

-- ---------------------------------------------------------------------------
-- Runtime, through the API roles.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is(jsonb_array_length(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b') -> 'reviews'), 4,
  'a manager gets the full snapshot of any employee');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
select is(jsonb_array_length(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-000000000003') -> 'reviews'), 3,
  'an employee gets their own snapshot');
select is(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-00000000000b'),
  '{"hash": null, "reviews": []}'::jsonb,
  'an employee asking about someone else gets an empty snapshot, not an error and not data');
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000b'), null,
  'authenticated employee A: review_source_hash for someone else''s reviews is null, not their hash');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
select is(public.get_review_snapshot('bbbbbbbb-0000-4000-8000-000000000003'),
  '{"hash": null, "reviews": []}'::jsonb,
  'a signed-in user with no employee record gets an empty snapshot');

set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select throws_ok($q$select public.get_review_snapshot('bbbbbbbb-0000-4000-8000-000000000003')$q$, '42501', null,
  'anon: calling get_review_snapshot is denied');
select throws_ok($q$select * from public.ai_insights$q$, '42501', null,
  'anon: reading ai_insights is denied');

reset role;
select * from finish();
rollback;

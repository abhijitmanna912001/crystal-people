-- AI insights, part 2: exact grants, RLS policies, and who can read or write what.
-- Run with: npx supabase test db   (local stack only)
--
-- Synthetic fixture people (rolled back at the end):
--   M, M2  managers with logins
--   A      employee with logins: approved+current insight, plus draft, rejected, superseded
--   B      employee with an approved insight whose stale_at is set (hash still matches)
--   D      employee with an approved insight whose hash no longer matches (stale_at null)
--   META   employee whose token CLAIMS to be a manager (forged), with an own approved insight
--   C      employee with no login      NOREC signed-in user with no employees row

create extension if not exists pgtap with schema extensions;

begin;
select plan(73);

-- ---- fixtures (run as postgres, which bypasses RLS) -------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager2@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.b@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.norecord@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.meta@example.com', '{"role":"manager"}', '{"role":"manager"}'),
  ('aaaaaaaa-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.d@example.com', '{}', '{}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002', 'pgtap.manager2@example.com', 'PgTap Manager Two', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000004', 'pgtap.b@example.com', 'PgTap B', 'Design', 'Designer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000005', null, 'pgtap.c@example.com', 'PgTap C', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-000000000006', 'pgtap.meta@example.com', 'PgTap Meta', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000007', 'aaaaaaaa-0000-4000-8000-000000000007', 'pgtap.d@example.com', 'PgTap D', 'Finance', 'Analyst', '2025-01-01', 'employee');

-- Two reviews each for A, B, D and META (A has three).
insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select e.id, m.review_month, 3, 3, 3, 'review ' || to_char(m.review_month, 'YYYY-MM'),
       'bbbbbbbb-0000-4000-8000-000000000001'
from (values
  ('bbbbbbbb-0000-4000-8000-000000000003'::uuid, 3),
  ('bbbbbbbb-0000-4000-8000-000000000004'::uuid, 2),
  ('bbbbbbbb-0000-4000-8000-000000000006'::uuid, 2),
  ('bbbbbbbb-0000-4000-8000-000000000007'::uuid, 2)
) as e (id, months)
cross join lateral (
  select (date '2026-01-01' + ((g - 1) || ' month')::interval)::date as review_month
  from generate_series(1, e.months) as g
) as m;

-- Seven finished runs, one per insight.
insert into public.ai_insight_generations (id, employee_id, requested_by, status, model, generated_content)
select ('dddddddd-0000-4000-8000-00000000000' || n)::uuid, e.id, 'bbbbbbbb-0000-4000-8000-000000000001',
       'succeeded', 'test-model-not-real',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'
from (values
  (1, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid), (2, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid),
  (3, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid), (4, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid),
  (5, 'bbbbbbbb-0000-4000-8000-000000000004'::uuid), (6, 'bbbbbbbb-0000-4000-8000-000000000007'::uuid),
  (7, 'bbbbbbbb-0000-4000-8000-000000000006'::uuid)
) as e (n, id);

-- Insights. Real hashes where the insight should be current.
insert into public.ai_insights
  (id, employee_id, generation_id, status, content, source_review_hash, source_review_count,
   source_first_month, source_last_month, created_by, approved_by, approved_at, stale_at)
select v.id, v.employee_id, v.generation_id, v.status::public.insight_status,
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       v.hash, 2, '2026-01-01', '2026-02-01', 'bbbbbbbb-0000-4000-8000-000000000001',
       case when v.status = 'approved' then 'bbbbbbbb-0000-4000-8000-000000000001'::uuid end,
       case when v.status = 'approved' then now() end,
       v.stale_at
from (values
  ('eeeeeeee-0000-4000-8000-000000000001'::uuid, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid, 'dddddddd-0000-4000-8000-000000000001'::uuid,
   'approved', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null::timestamptz),
  ('eeeeeeee-0000-4000-8000-000000000002'::uuid, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid, 'dddddddd-0000-4000-8000-000000000002'::uuid,
   'draft', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null),
  ('eeeeeeee-0000-4000-8000-000000000003'::uuid, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid, 'dddddddd-0000-4000-8000-000000000003'::uuid,
   'rejected', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null),
  ('eeeeeeee-0000-4000-8000-000000000004'::uuid, 'bbbbbbbb-0000-4000-8000-000000000003'::uuid, 'dddddddd-0000-4000-8000-000000000004'::uuid,
   'superseded', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), null),
  ('eeeeeeee-0000-4000-8000-000000000005'::uuid, 'bbbbbbbb-0000-4000-8000-000000000004'::uuid, 'dddddddd-0000-4000-8000-000000000005'::uuid,
   'approved', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000004'), now()),
  ('eeeeeeee-0000-4000-8000-000000000006'::uuid, 'bbbbbbbb-0000-4000-8000-000000000007'::uuid, 'dddddddd-0000-4000-8000-000000000006'::uuid,
   'approved', 'v1:' || repeat('0', 64), null),
  ('eeeeeeee-0000-4000-8000-000000000007'::uuid, 'bbbbbbbb-0000-4000-8000-000000000006'::uuid, 'dddddddd-0000-4000-8000-000000000007'::uuid,
   'approved', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000006'), null)
) as v (id, employee_id, generation_id, status, hash, stale_at);

-- Runs a statement and returns how many rows it changed. A data-modifying WITH
-- is not allowed inside a function argument, and an update that RLS filters to
-- zero rows raises no error, so the count is what proves the denial.
create function pg_temp.rows_changed(p_sql text)
returns integer
language plpgsql
as $$
declare
  n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants, exactly.
-- ---------------------------------------------------------------------------
select table_privs_are('public', 'ai_insights', 'authenticated', array[]::text[],
  'authenticated: no table-level privilege on ai_insights (SELECT is per column, and never created_by or approved_by)');
select table_privs_are('public', 'ai_insight_generations', 'authenticated', array['SELECT'],
  'authenticated: table-level SELECT only on ai_insight_generations');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.ai_insights'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.ai_insights', a.attname, 'UPDATE')),
  array['content', 'status'],
  'authenticated may UPDATE only content and status on ai_insights');
select ok(
  not (select bool_or(has_any_column_privilege('authenticated', t, 'INSERT'))
       from unnest(array['public.ai_insights', 'public.ai_insight_generations']) as t),
  'authenticated has no INSERT privilege on any column of either table');
select ok(not has_any_column_privilege('authenticated', 'public.ai_insight_generations', 'UPDATE'),
  'authenticated has no UPDATE privilege on any column of ai_insight_generations');

select table_privs_are('public', 'ai_insights', 'service_role', array[]::text[],
  'service_role has no privileges on ai_insights (not even the default TRUNCATE or TRIGGER)');
select table_privs_are('public', 'ai_insight_generations', 'service_role', array['SELECT'],
  'service_role: table-level SELECT only on ai_insight_generations');
select ok(not has_any_column_privilege('service_role', 'public.ai_insight_generations', 'INSERT'),
  'service_role may not INSERT into ai_insight_generations at all: runs start only through start_ai_generation');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.ai_insight_generations'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('service_role', 'public.ai_insight_generations', a.attname, 'UPDATE')),
  array['error_code', 'input_tokens', 'latency_ms', 'model', 'output_tokens', 'prompt_version', 'provider_requests', 'schema_version', 'status'],
  'service_role may UPDATE only run status and usage columns, never generated_content');

select policies_are('public', 'ai_insights',
  array['ai_insights_select_manager_or_own_approved', 'ai_insights_update_manager'],
  'ai_insights has a SELECT and an UPDATE policy, and no INSERT or DELETE policy');
select policies_are('public', 'ai_insight_generations',
  array['ai_insight_generations_select_manager'],
  'ai_insight_generations has one SELECT policy and no write policy');
select policy_roles_are('public', 'ai_insights', 'ai_insights_select_manager_or_own_approved',
  array['authenticated'], 'the ai_insights SELECT policy applies to authenticated only');
select policy_roles_are('public', 'ai_insights', 'ai_insights_update_manager',
  array['authenticated'], 'the ai_insights UPDATE policy applies to authenticated only');
select policy_roles_are('public', 'ai_insight_generations', 'ai_insight_generations_select_manager',
  array['authenticated'], 'the generations SELECT policy applies to authenticated only');

select triggers_are('public', 'ai_insights',
  array['ai_insights_guard_update', 'ai_insights_set_updated_at', 'ai_insights_supersede_previous'],
  'ai_insights has exactly the guard, updated_at and supersede triggers');
select triggers_are('public', 'ai_insight_generations',
  array['ai_insight_generations_guard_insert', 'ai_insight_generations_guard_update', 'ai_insight_generations_set_updated_at'],
  'ai_insight_generations has exactly the two guards and the updated_at trigger');

-- ---------------------------------------------------------------------------
-- Functions: who can execute them, and how they run.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('service_role',
    'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)', 'EXECUTE'),
  'service_role can execute create_ai_insight_draft');
select ok(
  not has_function_privilege('authenticated',
    'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)', 'EXECUTE')
  and not has_function_privilege('anon',
    'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)', 'EXECUTE'),
  'neither authenticated nor anon can execute create_ai_insight_draft');
select ok(
  not exists (
    select 1
    from pg_proc as p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
    where p.oid = 'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)'::regprocedure
      and a.grantee = 0 -- PUBLIC
  ),
  'create_ai_insight_draft is not executable by PUBLIC');
select ok(
  not (select bool_or(has_function_privilege('authenticated', f, 'EXECUTE'))
       from unnest(array[
         'private.guard_insight_update()',
         'private.supersede_previous_approved()',
         'private.guard_generation_insert()',
         'private.guard_generation_update()'
       ]) as f),
  'authenticated can execute none of the guard trigger functions');
select ok(
  not (select bool_or(has_function_privilege('anon', f, 'EXECUTE'))
       from unnest(array[
         'private.insight_evidence_preserved(jsonb, jsonb)',
         'private.guard_insight_update()',
         'private.supersede_previous_approved()',
         'private.guard_generation_insert()',
         'private.guard_generation_update()'
       ]) as f),
  'anon can execute none of the new private functions');
select is(
  (select count(*)::int from pg_proc as p
   where p.oid in (
       'private.insight_evidence_preserved(jsonb, jsonb)'::regprocedure,
       'private.guard_insight_update()'::regprocedure,
       'private.supersede_previous_approved()'::regprocedure,
       'private.guard_generation_insert()'::regprocedure,
       'private.guard_generation_update()'::regprocedure,
       'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)'::regprocedure)
     and not ('search_path=""' = any (coalesce(p.proconfig, array[]::text[])))),
  0, 'every new function pins search_path to an empty path');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc as p
   where p.prosecdef
     and p.oid in (
       'private.guard_insight_update()'::regprocedure,
       'private.supersede_previous_approved()'::regprocedure,
       'private.guard_generation_insert()'::regprocedure,
       'private.guard_generation_update()'::regprocedure,
       'public.create_ai_insight_draft(uuid, jsonb, text, text, text, text, integer, integer, integer)'::regprocedure)),
  array['create_ai_insight_draft', 'guard_generation_insert', 'supersede_previous_approved'],
  'only the draft function, the generation insert check and the supersede trigger are SECURITY DEFINER; the update guards run as the caller');

-- ---------------------------------------------------------------------------
-- Employee A: own approved, current insight only.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;

select is((select count(*)::int from public.ai_insights), 1,
  'employee A sees exactly one insight');
select is((select id::text from public.ai_insights), 'eeeeeeee-0000-4000-8000-000000000001',
  'employee A sees their approved, current insight');
select is(
  (select count(*)::int from public.ai_insights where status <> 'approved'), 0,
  'employee A sees no draft, rejected or superseded insight of their own');
select is(
  (select count(*)::int from public.ai_insights where employee_id <> 'bbbbbbbb-0000-4000-8000-000000000003'), 0,
  'employee A sees no other employee''s insight');
select is((select count(*)::int from public.ai_insight_generations), 0,
  'employee A reads no generation record');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', gen_random_uuid(),
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01',
       'bbbbbbbb-0000-4000-8000-000000000003')$q$,
  '42501', null, 'employee A can not insert an insight');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000003')$q$,
  '42501', null, 'employee A can not insert a generation record');
select throws_ok($q$delete from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000001'$q$,
  '42501', null, 'employee A can not delete an insight');
select throws_ok($q$delete from public.ai_insight_generations$q$, '42501', null,
  'employee A can not delete generation records');
select is(
  pg_temp.rows_changed($q$update public.ai_insights
     set content = '{"summary":"hacked","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'
     where id = 'eeeeeeee-0000-4000-8000-000000000001'$q$),
  0, 'employee A can not edit their own insight (no row matches the update policy)');
select is(
  pg_temp.rows_changed($q$update public.ai_insights set status = 'approved'
     where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$),
  0, 'employee A can not approve their own draft (it is neither visible nor updatable)');
select throws_ok(
  $q$update public.ai_insights set stale_at = null where id = 'eeeeeeee-0000-4000-8000-000000000001'$q$,
  '42501', null, 'employee A can not touch stale_at (no column privilege)');
select throws_ok(
  $q$update public.ai_insights set approved_by = 'bbbbbbbb-0000-4000-8000-000000000003' where id = 'eeeeeeee-0000-4000-8000-000000000001'$q$,
  '42501', null, 'employee A can not touch approved_by (no column privilege)');

-- ---------------------------------------------------------------------------
-- Employee B: the insight is approved but stale_at is set. D: approved, stale_at
-- null, but the hash no longer matches the reviews. Neither is visible.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 0,
  'employee B does not see an approved insight once stale_at is set');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000007","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 0,
  'employee D does not see an approved insight whose source hash no longer matches, even with stale_at null');

-- ---------------------------------------------------------------------------
-- META: the token claims manager. Roles come from employees.role, not the token.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000006","role":"authenticated","user_metadata":{"role":"manager"},"app_metadata":{"role":"manager"}}';
select is((select count(*)::int from public.ai_insights), 1,
  'a forged manager claim still sees only the employee''s own approved insight');
select is(
  (select count(*)::int from public.ai_insights where employee_id <> 'bbbbbbbb-0000-4000-8000-000000000006'), 0,
  'a forged manager claim sees no other employee''s insight');
select is((select count(*)::int from public.ai_insight_generations), 0,
  'a forged manager claim reads no generation record');
select is(
  pg_temp.rows_changed($q$update public.ai_insights set content = content$q$),
  0, 'a forged manager claim updates no insight');

-- ---------------------------------------------------------------------------
-- A signed-in user with no employees row.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 0,
  'a login with no employee record sees no insight');
select is((select count(*)::int from public.ai_insight_generations), 0,
  'a login with no employee record sees no generation record');

-- ---------------------------------------------------------------------------
-- Manager M: reads everything, writes only the two granted columns.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 7,
  'a manager reads every insight, including drafts, rejected, superseded and stale ones');
select is((select count(*)::int from public.ai_insight_generations), 7,
  'a manager reads every generation record');
select ok(
  (select bool_and(generated_content is not null) from public.ai_insight_generations),
  'a manager can read the original generated content');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000005', gen_random_uuid(),
       '{"summary":"forged","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01',
       'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'a manager can not insert an insight (drafts come only from create_ai_insight_draft)');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'a manager can not insert a generation record');
select throws_ok($q$delete from public.ai_insights$q$, '42501', null,
  'a manager can not delete insights');
select throws_ok($q$delete from public.ai_insight_generations$q$, '42501', null,
  'a manager can not delete generation records');
select throws_ok($q$update public.ai_insight_generations set error_code = 'rate_limited'$q$, '42501', null,
  'a manager can not update generation records');
select throws_ok($q$update public.ai_insights set stale_at = null where id = 'eeeeeeee-0000-4000-8000-000000000005'$q$,
  '42501', null, 'a manager can not clear stale_at');
select throws_ok($q$update public.ai_insights set approved_by = 'bbbbbbbb-0000-4000-8000-000000000001' where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'a manager can not write approved_by themselves');
select throws_ok($q$update public.ai_insights set approved_at = now() where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'a manager can not write approved_at themselves');
select throws_ok($q$update public.ai_insights set source_review_hash = 'v1:' || repeat('1', 64) where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'a manager can not rewrite the source hash');
select throws_ok($q$update public.ai_insights set employee_id = 'bbbbbbbb-0000-4000-8000-000000000004' where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'a manager can not move an insight to another employee');
select throws_ok($q$update public.ai_insights set status = 'superseded' where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'a manager can not mark an insight superseded (system only)');

-- ---------------------------------------------------------------------------
-- anon
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select throws_ok($q$select * from public.ai_insights$q$, '42501', null,
  'anon can not read insights');
select throws_ok($q$select * from public.ai_insight_generations$q$, '42501', null,
  'anon can not read generation records');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'anon can not insert a generation record');
select throws_ok(
  $q$select public.create_ai_insight_draft(gen_random_uuid(), '{}', 'x', 'm', 'p', 's', 1, 1, 1)$q$,
  '42501', null, 'anon can not call create_ai_insight_draft');

-- ---------------------------------------------------------------------------
-- authenticated (a manager) can not call create_ai_insight_draft either.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok(
  $q$select public.create_ai_insight_draft(gen_random_uuid(), '{}', 'x', 'm', 'p', 's', 1, 1, 1)$q$,
  '42501', null, 'a signed-in manager can not call create_ai_insight_draft');

-- ---------------------------------------------------------------------------
-- service_role: records runs, can not touch insights or a run's output.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;

select throws_ok($q$select * from public.ai_insights$q$, '42501', null,
  'service_role can not read insights directly');
select throws_ok(
  $q$insert into public.ai_insights (employee_id, generation_id, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
     values ('bbbbbbbb-0000-4000-8000-000000000005', gen_random_uuid(),
       '{"summary":"forged","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2, '2026-01-01', '2026-02-01',
       'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'service_role can not insert an insight directly');
select throws_ok($q$update public.ai_insights set status = 'approved'$q$, '42501', null,
  'service_role can not update insights');
select is((select count(*)::int from public.ai_insight_generations), 7,
  'service_role reads the generation log (for cooldown and daily cap)');
select lives_ok(
  $q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  'service_role can start a run through start_ai_generation');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by)
     values ('bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'service_role can not insert a run directly');
select throws_ok(
  $q$insert into public.ai_insight_generations (employee_id, requested_by, status)
     values ('bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded')$q$,
  '42501', null, 'service_role can not insert a run with a chosen status');
select throws_ok(
  $q$update public.ai_insight_generations set generated_content = '{}' where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005'$q$,
  '42501', null, 'service_role can not write generated_content');
select throws_ok($q$delete from public.ai_insight_generations$q$, '42501', null,
  'service_role can not delete generation records');
select throws_ok($q$truncate public.ai_insight_generations$q$, '42501', null,
  'service_role can not truncate generation records');

reset role;
select * from finish();
rollback;

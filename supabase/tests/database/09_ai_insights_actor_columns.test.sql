-- AI insights, part 5: who created and who approved an insight is not readable
-- through the API, by anyone. Run with: npx supabase test db   (local stack only)
--
-- Employees (the follow-up from Task 3) must not see the employees.id of the
-- managers involved. Column grants belong to a role and managers and employees
-- share `authenticated`, so created_by and approved_by are unreadable through the
-- table for both. Managers get the NAMES from get_ai_insight_provenance.
-- What must NOT change: which rows each role sees, and every write rule.
--
-- Synthetic fixtures (rolled back at the end):
--   M manager (login)   A employee (login) with an approved, current insight
--   B employee (login) with a draft         NOREC a login with no employee record

create extension if not exists pgtap with schema extensions;

begin;
select plan(39);

-- ---- fixtures (as postgres) --------------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.b@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.norecord@example.com', '{}', '{}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', null, 'pgtap.manager2@example.com', 'PgTap Approver', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000004', 'pgtap.b@example.com', 'PgTap B', 'Design', 'Designer', '2025-01-01', 'employee');

insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select e.id, m.review_month, 3, 3, 3, 'review ' || to_char(m.review_month, 'YYYY-MM'), 'bbbbbbbb-0000-4000-8000-000000000001'
from (values ('bbbbbbbb-0000-4000-8000-000000000003'::uuid), ('bbbbbbbb-0000-4000-8000-000000000004'::uuid)) as e (id)
cross join (values (date '2026-01-01'), (date '2026-02-01')) as m (review_month);

insert into public.ai_insight_generations (id, employee_id, requested_by, status, model, generated_content) values
  ('dddddddd-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'm', '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}'),
  ('dddddddd-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'm', '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}');

-- A: approved by the SECOND manager, created for the first. B: a draft.
insert into public.ai_insights
  (id, employee_id, generation_id, status, content, source_review_hash, source_review_count,
   source_first_month, source_last_month, created_by, approved_by, approved_at)
values
  ('eeeeeeee-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-000000000001', 'approved',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
   private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), 2, '2026-01-01', '2026-02-01',
   'bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', now()),
  ('eeeeeeee-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000004', 'dddddddd-0000-4000-8000-000000000002', 'draft',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
   private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000004'), 2, '2026-01-01', '2026-02-01',
   'bbbbbbbb-0000-4000-8000-000000000001', null, null);

-- ---------------------------------------------------------------------------
-- The grant, exactly
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.ai_insights'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.ai_insights', a.attname, 'SELECT')),
  array['approved_at', 'content', 'created_at', 'employee_id', 'id', 'source_first_month',
        'source_last_month', 'source_review_count', 'stale_at', 'status', 'updated_at'],
  'authenticated may SELECT only the columns a screen shows (not created_by, approved_by, generation_id or source_review_hash)');
select ok(not has_column_privilege('authenticated', 'public.ai_insights', 'generation_id', 'SELECT'),
  'authenticated may not SELECT generation_id');
select ok(not has_column_privilege('authenticated', 'public.ai_insights', 'source_review_hash', 'SELECT'),
  'authenticated may not SELECT source_review_hash');
select ok(not has_column_privilege('authenticated', 'public.ai_insights', 'created_by', 'SELECT'),
  'authenticated may not SELECT created_by');
select ok(not has_column_privilege('authenticated', 'public.ai_insights', 'approved_by', 'SELECT'),
  'authenticated may not SELECT approved_by');
select ok(not has_table_privilege('authenticated', 'public.ai_insights', 'SELECT'),
  'there is no table-level SELECT for authenticated, so select * is refused');
select ok(not has_any_column_privilege('anon', 'public.ai_insights', 'SELECT'),
  'anon still reads nothing');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_attribute as a
   where a.attrelid = 'public.ai_insights'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.ai_insights', a.attname, 'UPDATE')),
  array['content', 'status'],
  'the UPDATE columns are unchanged: content and status only');

-- ---------------------------------------------------------------------------
-- Employee A: reads their approved insight, but not who made or approved it
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;

select is((select count(*)::int from public.ai_insights), 1,
  'employee A still sees exactly their own approved, current insight (row visibility is unchanged)');
select is((select status::text from public.ai_insights), 'approved', 'employee A reads the status');
select ok((select approved_at is not null from public.ai_insights), 'employee A may read WHEN it was approved');
select is((select content ->> 'summary' from public.ai_insights), 's', 'employee A reads the content');
select throws_ok($q$select approved_by from public.ai_insights$q$, '42501', null,
  'employee A can not read approved_by');
select throws_ok($q$select created_by from public.ai_insights$q$, '42501', null,
  'employee A can not read created_by');
select throws_ok($q$select * from public.ai_insights$q$, '42501', null,
  'employee A can not select *');
select throws_ok($q$select count(*) from public.ai_insights where approved_by is not null$q$, '42501', null,
  'employee A can not even filter on approved_by (no probing through a WHERE clause)');
select throws_ok($q$select id from public.ai_insights order by created_by$q$, '42501', null,
  'employee A can not sort by created_by');
select throws_ok($q$select to_jsonb(i) from public.ai_insights as i$q$, '42501', null,
  'employee A can not read the whole row as JSON');
select is((select count(*)::int from public.get_ai_insight_provenance('eeeeeeee-0000-4000-8000-000000000001')), 0,
  'employee A gets no provenance, not even for their own insight');

-- ---------------------------------------------------------------------------
-- Manager M: sees every row, and also not the ids; gets names from the function
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 2, 'a manager still sees every insight');
select throws_ok($q$select approved_by from public.ai_insights$q$, '42501', null,
  'a manager can not read approved_by through the table either');
select throws_ok($q$select created_by from public.ai_insights$q$, '42501', null,
  'a manager can not read created_by through the table either');
select throws_ok($q$select * from public.ai_insights$q$, '42501', null,
  'a manager can not select *');
select is(
  (select created_by_name || ' / ' || approved_by_name from public.get_ai_insight_provenance('eeeeeeee-0000-4000-8000-000000000001')),
  'PgTap Manager / PgTap Approver',
  'a manager gets the NAMES of who created and who approved an insight');
select is(
  (select created_by_name || ' / ' || coalesce(approved_by_name, 'nobody') from public.get_ai_insight_provenance('eeeeeeee-0000-4000-8000-000000000002')),
  'PgTap Manager / nobody',
  'a draft has a creator and no approver');
select is((select count(*)::int from public.get_ai_insight_provenance(gen_random_uuid())), 0,
  'an unknown insight gives no rows');
-- ---------------------------------------------------------------------------
-- Writes still work as before
-- ---------------------------------------------------------------------------
select lives_ok(
  $q$update public.ai_insights set content = jsonb_set(content, '{summary}', '"edited"') where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  'a manager can still edit a draft');
select is((select content ->> 'summary' from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000002'), 'edited',
  'and read the edit back');
select lives_ok(
  $q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  'a manager can still approve a current draft (the guard reads created_by and approved_by itself)');
select is((select count(*)::int from public.ai_insights where status = 'approved'), 2,
  'and now each of the two employees has exactly one approved insight');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000001'), 'approved',
  'A''s approved insight is untouched (different employee)');
select throws_ok($q$update public.ai_insights set approved_by = 'bbbbbbbb-0000-4000-8000-000000000001' where id = 'eeeeeeee-0000-4000-8000-000000000002'$q$,
  '42501', null, 'writing approved_by is still denied');

-- the approval was stamped from the session even though it can not be read here
reset role;
select is(
  (select approved_by::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000002'),
  'bbbbbbbb-0000-4000-8000-000000000001',
  'the stored approver is the manager who approved (read here as the database owner)');

-- ---------------------------------------------------------------------------
-- A login with no employee record, and anon
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.ai_insights), 0, 'a login with no employee record sees no insight');
select is((select count(*)::int from public.get_ai_insight_provenance('eeeeeeee-0000-4000-8000-000000000001')), 0,
  'and gets no provenance');

set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select throws_ok($q$select id from public.ai_insights$q$, '42501', null, 'anon reads nothing');
select throws_ok($q$select * from public.get_ai_insight_provenance('eeeeeeee-0000-4000-8000-000000000001')$q$, '42501', null,
  'anon can not call the provenance function');

reset role;
select ok(not has_function_privilege('anon', 'public.get_ai_insight_provenance(uuid)', 'EXECUTE'),
  'anon has no EXECUTE on get_ai_insight_provenance');
select ok(has_function_privilege('authenticated', 'public.get_ai_insight_provenance(uuid)', 'EXECUTE'),
  'authenticated has EXECUTE (the function itself refuses non-managers)');

select * from finish();
rollback;

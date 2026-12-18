-- Who can read, create and change performance reviews, and reviewer identity.
-- Run with: npx supabase test db   (local stack only)
--
-- Same fixture people as 02_employees_access.test.sql:
--   M, M2 managers (with logins)   A, B employees (with logins)
--   C employee without a login     META employee whose token claims "manager"
--   NOREC signed-in user with no employees row

create extension if not exists pgtap with schema extensions;

begin;
select plan(38);

-- ---- fixtures (run as postgres, which bypasses RLS) ------------------------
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
  ('aaaaaaaa-0000-4000-8000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.meta@example.com', '{"role":"manager"}', '{"role":"manager"}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002', 'pgtap.manager2@example.com', 'PgTap Manager Two', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000004', 'pgtap.b@example.com', 'PgTap B', 'Design', 'Designer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000005', null, 'pgtap.c@example.com', 'PgTap C', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-000000000006', 'pgtap.meta@example.com', 'PgTap Meta', 'Finance', 'Analyst', '2025-01-01', 'employee');

insert into public.performance_reviews
  (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id) values
  ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000003', '2026-03-01', 3, 3, 3, 'review of A', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('cccccccc-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000004', '2026-03-01', 4, 4, 4, 'review of B', 'bbbbbbbb-0000-4000-8000-000000000001');

do $$ begin
  perform set_config('test.total_reviews', (select count(*)::text from public.performance_reviews), true);
end $$;

-- ---------------------------------------------------------------------------
-- Employee A: reads only their own review, writes nothing.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;

select is((select count(*)::int from public.performance_reviews), 1,
  'employee A sees exactly one review');
select is((select id::text from public.performance_reviews), 'cccccccc-0000-4000-8000-000000000001',
  'employee A sees their own review');
select is((select count(*)::int from public.performance_reviews where employee_id = 'bbbbbbbb-0000-4000-8000-000000000004'), 0,
  'employee A can not see employee B''s review (isolation)');

select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 5, 5, 5, 'self review')$q$,
  '42501', null, 'employee A can not write a review of themselves');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000004', '2026-05-01', 1, 1, 1, 'review of a colleague')$q$,
  '42501', null, 'employee A can not write a review of a colleague');
-- RLS hides rows from an UPDATE the user may not make: no error, zero rows
-- changed. The effect is checked below as postgres.
select lives_ok($q$update public.performance_reviews set feedback = 'tampered'$q$,
  'employee A updating reviews raises no error (but changes nothing, see below)');
select throws_ok($q$delete from public.performance_reviews where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'employee A can not delete reviews');

reset role;
select is((select count(*)::int from public.performance_reviews where feedback = 'tampered'), 0,
  'employee A''s update changed no review');

-- ---------------------------------------------------------------------------
-- Employee B.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;

select is((select id::text from public.performance_reviews), 'cccccccc-0000-4000-8000-000000000002',
  'employee B sees only their own review');

-- ---------------------------------------------------------------------------
-- Manager M: reads every review, creates and edits reviews, reviewer is derived.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.performance_reviews where id::text like 'cccccccc-0000-4000-8000-00000000000_'), 2,
  'the manager sees both fixture reviews');
select is((select count(*)::int from public.performance_reviews), current_setting('test.total_reviews')::int,
  'the manager sees every review that exists');

select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-05-01', 4, 4, 4, 'created by manager')$q$,
  'the manager can create a review (no reviewer_id sent)');
select is(
  (select reviewer_id::text from public.performance_reviews
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-05-01'),
  'bbbbbbbb-0000-4000-8000-000000000001',
  'the new review''s reviewer is the signed-in manager, set by the database');

select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-06-01', 4, 4, 4, 'forged', 'bbbbbbbb-0000-4000-8000-000000000004')$q$,
  '42501', null, 'a forged reviewer_id (another person) is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-06-01', 4, 4, 4, 'own id', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'even the manager''s own id is rejected when sent as reviewer_id (the column is not writable)');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000002', '2026-06-01', 4, 4, 4, 'reviewing a manager')$q$,
  '23514', null, 'a manager can not be reviewed');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2025-12-01', 4, 4, 4, 'before the period')$q$,
  '23514', null, 'a month before the review period is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-03-01', 4, 4, 4, 'duplicate month')$q$,
  '23505', null, 'a second review for the same employee and month is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-07-01', 6, 4, 4, 'score too high')$q$,
  '23514', null, 'a score of 6 is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-07-01', 4, 4, 4, '   ')$q$,
  '23514', null, 'blank feedback is rejected');

select lives_ok(
  $q$update public.performance_reviews
     set output_quality = 5, attendance = 5, teamwork = 5, feedback = 'edited by manager'
     where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  'the manager can edit scores and feedback');
select is((select feedback from public.performance_reviews where id = 'cccccccc-0000-4000-8000-000000000001'),
  'edited by manager', 'the edit was saved');
select lives_ok(
  $q$update public.performance_reviews set feedback = 'edited B' where id = 'cccccccc-0000-4000-8000-000000000002'$q$,
  'the manager can edit any employee''s review');
select is((select feedback from public.performance_reviews where id = 'cccccccc-0000-4000-8000-000000000002'),
  'edited B', 'the second edit was saved');

select throws_ok($q$update public.performance_reviews set employee_id = 'bbbbbbbb-0000-4000-8000-000000000004' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not move a review to another employee');
select throws_ok($q$update public.performance_reviews set review_month = '2026-02-01' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not change a review''s month');
select throws_ok($q$update public.performance_reviews set reviewer_id = 'bbbbbbbb-0000-4000-8000-000000000002' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not change a review''s reviewer');
select throws_ok($q$update public.performance_reviews set id = gen_random_uuid() where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not change a review''s id');
select throws_ok($q$update public.performance_reviews set created_at = now() - interval '1 day' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not change created_at');
select throws_ok($q$update public.performance_reviews set updated_at = now() where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not set updated_at');
select throws_ok($q$update public.performance_reviews set output_quality = 0 where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '23514', null, 'an edit with a score of 0 is rejected');
select throws_ok($q$delete from public.performance_reviews where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'the manager can not delete reviews');

-- ---------------------------------------------------------------------------
-- A second manager: can not act as, or impersonate, the first.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';

select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-06-01', 3, 3, 3, 'created by manager two')$q$,
  'the second manager can create a review');
select is(
  (select reviewer_id::text from public.performance_reviews
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-06-01'),
  'bbbbbbbb-0000-4000-8000-000000000002',
  'its reviewer is the second manager, not the first');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-07-01', 3, 3, 3, 'impersonation', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '42501', null, 'the second manager can not write a review as the first manager');
select is((select count(*)::int from public.performance_reviews where id::text like 'cccccccc-0000-4000-8000-00000000000_'), 2,
  'the second manager also sees reviews written by the first');

-- ---------------------------------------------------------------------------
-- Users who must not be able to create reviews at all.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'no employee record')$q$,
  '42501', null, 'a signed-in user with no employee record can not create a review');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000006","role":"authenticated","app_metadata":{"role":"manager"},"user_metadata":{"role":"manager"}}';
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'metadata says manager')$q$,
  '42501', null, 'claiming the manager role in token or metadata does not allow creating a review');

reset role;
select * from finish();
rollback;

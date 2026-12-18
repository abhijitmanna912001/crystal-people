-- Constraints, guard triggers, reviewer derivation and the review_settings singleton.
-- Run with: npx supabase test db   (local stack only)
--
-- Most statements run as `postgres` (which bypasses RLS) so the constraint or
-- trigger under test is the only thing that can stop them. Reviewer derivation
-- is exercised by setting the JWT claims a request would carry.
--
-- Fixture people (synthetic, rolled back at the end):
--   M, M2 managers   A, B employees   C employee without a login
--   D employee who starts 2026-07     NOREC signed-in user with no employees row

create extension if not exists pgtap with schema extensions;

begin;
select plan(62);

-- ---- fixtures --------------------------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager2@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.norecord@example.com', '{}', '{}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002', 'pgtap.manager2@example.com', 'PgTap Manager Two', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000004', null, 'pgtap.b@example.com', 'PgTap B', 'Design', 'Designer', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000005', null, 'pgtap.c@example.com', 'PgTap C', 'Finance', 'Analyst', '2025-01-01', 'employee'),
  ('bbbbbbbb-0000-4000-8000-000000000007', null, 'pgtap.d@example.com', 'PgTap D', 'Finance', 'Analyst', '2026-07-01', 'employee');

insert into public.performance_reviews
  (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id) values
  ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000003', '2026-03-01', 3, 3, 3, 'review of A', 'bbbbbbbb-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Review constraints
-- ---------------------------------------------------------------------------
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-03-01', 3, 3, 3, 'dup', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23505', null, 'one review per employee and month');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 0, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'output_quality below 1 is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 6, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'attendance above 5 is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 0, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'teamwork below 1 is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, E'  \n ', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'whitespace-only feedback is rejected');
select throws_ok(
  format($q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
            values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, %L, 'bbbbbbbb-0000-4000-8000-000000000001')$q$, repeat('x', 1001)),
  '23514', null, 'feedback of 1001 characters is rejected');
select lives_ok(
  format($q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
            values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-04-01', 3, 3, 3, %L, 'bbbbbbbb-0000-4000-8000-000000000001')$q$, repeat('x', 1000)),
  'feedback of exactly 1000 characters is accepted');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, null, 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23502', null, 'missing feedback is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-15', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a review month that is not the first of the month is rejected');

-- ---------------------------------------------------------------------------
-- Employee constraints
-- ---------------------------------------------------------------------------
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('Upper@example.com', 'X', 'X', 'X', '2026-01-01')$q$,
  '23514', null, 'an email with capital letters is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('no-at-sign', 'X', 'X', 'X', '2026-01-01')$q$,
  '23514', null, 'an email without @ is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('pgtap.a@example.com', 'X', 'X', 'X', '2026-01-01')$q$,
  '23505', null, 'a duplicate email is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('pgtap.new@example.com', 'X', 'X', 'X', '2026-01-15')$q$,
  '23514', null, 'a start month that is not the first of the month is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('pgtap.new@example.com', '  ', 'X', 'X', '2026-01-01')$q$,
  '23514', null, 'a blank name is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('has space@example.com', 'X', 'X', 'X', '2026-01-01')$q$,
  '23514', null, 'an email containing whitespace is rejected');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month)
     values ('pgtap.new@example.com', E'\t\n', 'X', 'X', '2026-01-01')$q$,
  '23514', null, 'a name made only of tabs and newlines is rejected');
select throws_ok(
  $q$insert into public.employees (auth_user_id, email, name, department, job_title, start_month)
     values ('aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.new@example.com', 'X', 'X', 'X', '2026-01-01')$q$,
  '23505', null, 'one login can be linked to only one employee');
select throws_ok(
  $q$insert into public.employees (email, name, department, job_title, start_month, role)
     values ('pgtap.new@example.com', 'X', 'X', 'X', '2026-01-01', 'boss')$q$,
  '22P02', null, 'a role outside the enum is rejected');

-- ---------------------------------------------------------------------------
-- Insert guard as the database administrator (no signed-in user): roles and window
-- ---------------------------------------------------------------------------
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2025-12-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a month before the period start is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2027-01-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a month after the reference month is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000007', '2026-06-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a month before the employee''s start month is rejected');
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000007', '2026-07-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'the employee''s start month itself is accepted');
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000004', '2026-12-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'the reference month itself is accepted');
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-01-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'the period start month itself is accepted');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000002', '2026-05-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23514', null, 'a manager can not be the reviewed person');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values (gen_random_uuid(), '2026-05-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  '23503', null, 'an unknown employee is rejected');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, 'x', 'bbbbbbbb-0000-4000-8000-000000000004')$q$,
  '42501', null, 'an employee can not be the reviewer');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, 'x')$q$,
  '23502', null, 'without a signed-in user, a reviewer must be named');
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000003', '2026-05-01', 3, 3, 3, 'x', gen_random_uuid())$q$,
  '42501', null, 'an unknown reviewer id is rejected');

-- ---------------------------------------------------------------------------
-- Reviewer derivation from auth.uid(). These run as postgres but carry a JWT
-- subject, so the trigger takes the signed-in branch: whatever reviewer_id the
-- statement names is overwritten with the real reviewer.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-05-01', 3, 3, 3, 'forged reviewer', 'bbbbbbbb-0000-4000-8000-000000000004')$q$,
  'a forged reviewer_id does not stop a manager''s insert');
select is(
  (select reviewer_id::text from public.performance_reviews
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-05-01'),
  'bbbbbbbb-0000-4000-8000-000000000001',
  'the forged reviewer_id was overwritten with the signed-in manager');
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-06-01', 3, 3, 3, 'omitted reviewer')$q$,
  'an omitted reviewer_id is filled in');
select is(
  (select reviewer_id::text from public.performance_reviews
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-06-01'),
  'bbbbbbbb-0000-4000-8000-000000000001',
  'the omitted reviewer_id was derived from the signed-in manager');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-07-01', 3, 3, 3, 'acting as the other manager', 'bbbbbbbb-0000-4000-8000-000000000001')$q$,
  'a manager naming another manager as reviewer does not stop the insert');
select is(
  (select reviewer_id::text from public.performance_reviews
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000005' and review_month = '2026-07-01'),
  'bbbbbbbb-0000-4000-8000-000000000002',
  'a manager can not act as another reviewer: the real signed-in manager is recorded');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'from an employee')$q$,
  '42501', null, 'a signed-in employee can not create a review');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'no employee record')$q$,
  '42501', null, 'a signed-in user with no employee record can not create a review');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-0000000000ee","role":"authenticated"}';
select throws_ok(
  $q$insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback)
     values ('bbbbbbbb-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'unknown user')$q$,
  '42501', null, 'an unknown user id can not create a review');

set local request.jwt.claims = '';

-- ---------------------------------------------------------------------------
-- Immutability and updated_at
-- ---------------------------------------------------------------------------
select throws_ok($q$update public.performance_reviews set id = gen_random_uuid() where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'a review''s id can not change');
select throws_ok($q$update public.performance_reviews set employee_id = 'bbbbbbbb-0000-4000-8000-000000000004' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'a review''s employee can not change');
select throws_ok($q$update public.performance_reviews set review_month = '2026-02-01' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'a review''s month can not change');
select throws_ok($q$update public.performance_reviews set reviewer_id = 'bbbbbbbb-0000-4000-8000-000000000002' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'a review''s reviewer can not change, even for the database administrator');
select throws_ok($q$update public.performance_reviews set created_at = now() - interval '1 day' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  '42501', null, 'a review''s creation time can not change');

select lives_ok($q$update public.performance_reviews set output_quality = 5, feedback = 'edited' where id = 'cccccccc-0000-4000-8000-000000000001'$q$,
  'scores and feedback can change');
select ok(
  (select updated_at > created_at from public.performance_reviews where id = 'cccccccc-0000-4000-8000-000000000001'),
  'updated_at is advanced by the database when a review changes');

select lives_ok($q$update public.employees set name = 'PgTap A Renamed' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  'the administrator can edit an employee');
select ok(
  (select updated_at > created_at from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000003'),
  'updated_at is advanced by the database when an employee changes');

-- ---------------------------------------------------------------------------
-- review_settings: a true singleton with a valid range
-- ---------------------------------------------------------------------------
select throws_ok(
  $q$insert into public.review_settings (id, period_start, reference_month) values (false, '2026-01-01', '2026-12-01')$q$,
  '23514', null, 'a row with id = false is rejected');
select throws_ok(
  $q$insert into public.review_settings (period_start, reference_month) values ('2026-01-01', '2026-12-01')$q$,
  '23505', null, 'a second row is rejected');
select throws_ok($q$delete from public.review_settings$q$,
  '42501', null, 'the settings row can not be deleted');
select throws_ok($q$truncate public.review_settings$q$,
  '42501', null, 'the settings table can not be truncated');
select throws_ok($q$update public.review_settings set period_start = '2026-01-15'$q$,
  '23514', null, 'a period start that is not the first of a month is rejected');
select throws_ok($q$update public.review_settings set reference_month = '2026-12-31'$q$,
  '23514', null, 'a reference month that is not the first of a month is rejected');
select throws_ok($q$update public.review_settings set period_start = '2027-01-01'$q$,
  '23514', null, 'a period that starts after the reference month is rejected');
select lives_ok($q$update public.review_settings set period_start = '2026-02-01', reference_month = '2026-11-01'$q$,
  'the administrator can change the window to a valid range');
select lives_ok($q$update public.review_settings set period_start = '2026-05-01', reference_month = '2026-05-01'$q$,
  'a one-month window (start equals reference) is valid');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($q$insert into public.review_settings (period_start, reference_month) values ('2026-01-01', '2026-12-01')$q$,
  '42501', null, 'even a manager can not insert review_settings');
select throws_ok($q$update public.review_settings set reference_month = '2030-01-01'$q$,
  '42501', null, 'even a manager can not update review_settings');
select throws_ok($q$delete from public.review_settings$q$,
  '42501', null, 'even a manager can not delete review_settings');
reset role;

-- ---------------------------------------------------------------------------
-- The triggers are attached
-- ---------------------------------------------------------------------------
select triggers_are('public', 'performance_reviews',
  array[
    'performance_reviews_guard_insert',
    'performance_reviews_guard_update',
    'performance_reviews_mark_insights_stale',
    'performance_reviews_set_updated_at'
  ],
  'performance_reviews has exactly the four expected triggers');
select triggers_are('public', 'review_settings',
  array['review_settings_block_delete', 'review_settings_block_truncate'],
  'review_settings has exactly the two removal-blocking triggers');
select triggers_are('public', 'employees',
  array['employees_set_updated_at'],
  'employees has exactly the updated_at trigger');

select * from finish();
rollback;

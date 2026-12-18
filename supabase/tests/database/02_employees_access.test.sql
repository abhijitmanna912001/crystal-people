-- Who can see and change employee records.
-- Run with: npx supabase test db   (local stack only)
--
-- Fixture people (all synthetic, rolled back at the end):
--   M  manager, login          M2 second manager, login
--   A  employee, login         B  employee, login
--   C  employee, no login      META employee whose token and auth metadata
--                              CLAIM to be a manager (they are not)
--   NOREC  a signed-in auth user with no employees row at all

create extension if not exists pgtap with schema extensions;

begin;
select plan(25);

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
  -- The auth-side metadata says "manager". It must grant nothing.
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

-- Remember how many employees exist (the seed may add more) for "sees all".
do $$ begin
  perform set_config('test.total_employees', (select count(*)::text from public.employees), true);
end $$;

-- ---------------------------------------------------------------------------
-- Employee A: sees only A, changes nothing.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;

select is((select count(*)::int from public.employees), 1,
  'employee A sees exactly one employee row');
select is((select id::text from public.employees), 'bbbbbbbb-0000-4000-8000-000000000003',
  'employee A sees their own row');
select is((select count(*)::int from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000004'), 0,
  'employee A can not see employee B (isolation)');
select is((select count(*)::int from public.employees where role = 'manager'), 0,
  'employee A can not see the managers');
select is((select count(*)::int from public.review_settings), 1,
  'employee A can read the review window');

select throws_ok($q$update public.employees set name = 'Renamed' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'employee A can not edit their own profile');
select throws_ok($q$update public.employees set role = 'manager' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'employee A can not promote themselves');
select throws_ok($q$update public.employees set auth_user_id = 'aaaaaaaa-0000-4000-8000-000000000001' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'employee A can not re-link their record to the manager login');
select throws_ok($q$insert into public.employees (email, name, department, job_title, start_month, role)
                    values ('pgtap.new@example.com', 'New', 'X', 'X', '2026-01-01', 'manager')$q$,
  '42501', null, 'employee A can not create a manager record');
select throws_ok($q$delete from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'employee A can not delete their record');

-- ---------------------------------------------------------------------------
-- Employee B: the mirror image, so isolation is proven in both directions.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000004","role":"authenticated"}';

select is((select id::text from public.employees), 'bbbbbbbb-0000-4000-8000-000000000004',
  'employee B sees only their own row');
select is((select count(*)::int from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000003'), 0,
  'employee B can not see employee A (isolation)');

-- ---------------------------------------------------------------------------
-- Manager: reads everyone, still can not edit employee records through the API.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.employees where id::text like 'bbbbbbbb-0000-4000-8000-00000000000_'), 6,
  'the manager sees all six fixture employees');
select is((select count(*)::int from public.employees), current_setting('test.total_employees')::int,
  'the manager sees every employee row that exists');
select ok((select private.is_manager()), 'private.is_manager() is true for the manager');
select throws_ok($q$update public.employees set name = 'Renamed' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'the manager can not edit employee records through the API');
select throws_ok($q$update public.employees set role = 'manager' where id = 'bbbbbbbb-0000-4000-8000-000000000003'$q$,
  '42501', null, 'the manager can not change anyone''s role through the API');
select throws_ok($q$delete from public.employees where id = 'bbbbbbbb-0000-4000-8000-000000000005'$q$,
  '42501', null, 'the manager can not delete employees through the API');

-- ---------------------------------------------------------------------------
-- A signed-in user with NO employees row: no people, no reviews, not a manager.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000005","role":"authenticated"}';

select is((select count(*)::int from public.employees), 0,
  'a user with no employee record sees no employees');
select is((select count(*)::int from public.performance_reviews), 0,
  'a user with no employee record sees no reviews');
select ok(not (select private.is_manager()), 'a user with no employee record is not a manager');
select is((select private.current_employee_id()), null::uuid,
  'a user with no employee record has no employee id');

-- ---------------------------------------------------------------------------
-- Metadata escalation: a token that CLAIMS the manager role, on an account whose
-- auth metadata also says "manager", but whose employees.role is "employee".
-- Only employees.role counts.
-- ---------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000006","role":"authenticated","app_metadata":{"role":"manager"},"user_metadata":{"role":"manager"},"user_role":"manager","app_role":"manager"}';

select ok(not (select private.is_manager()),
  'metadata and token claims saying "manager" do not make a user a manager');
select is((select count(*)::int from public.employees), 1,
  'the metadata-escalation user still sees only their own employee row');
select is((select count(*)::int from public.performance_reviews), 0,
  'the metadata-escalation user sees no other person''s reviews');

reset role;
select * from finish();
rollback;

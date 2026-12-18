-- Hosted demo data for Crystal People. SYNTHETIC DATA ONLY.
--
-- Target: the disposable hosted project `crystal-people-demo`
--         (project ref mwttntymcrrfbktgjglb, Mumbai, ap-south-1).
--
-- This is NOT supabase/seed.sql. That file is the LOCAL seed: it creates Auth
-- users with a public password and is never run on a hosted project. This file
-- never touches auth.users or auth.identities. The three Auth users are created
-- separately in the Supabase Dashboard, and this script only LINKS to them.
--
-- WHAT IT WRITES (the same synthetic baseline as the local seed):
--   * 1 review_settings row (review window January to December 2026)
--   * 21 employees: manager Marcus Hale and 20 employees
--   * 164 performance reviews
-- Auth links are resolved from auth.users by email address, never by UUID:
--   marcus.hale@example.com        -> Marcus Hale (manager)
--   amara.okafor@example.com       -> Amara Okafor (emp-001)
--   bastian.lindqvist@example.com  -> Bastian Lindqvist (emp-002)
-- The other 18 employees deliberately have no login.
--
-- HOW TO RUN (psql 10 or later; NOT the Dashboard SQL editor):
--   psql "<connection string for the target project>" \
--     -v expected_project_ref=mwttntymcrrfbktgjglb \
--     -f supabase/hosted/seed-demo.sql
-- Let psql prompt for the password. Do not put it on the command line. See
-- docs/deployment.md, "Hosted demo data", for the prerequisites and the checks.
--
-- SAFETY. Everything below is ONE transaction. Any failed check or statement
-- rolls everything back; the script has no code path that updates or deletes a
-- row. In order, before any write, it refuses unless:
--   1. The operator passed -v expected_project_ref=<this project's ref>.
--   2. The connection that psql ACTUALLY opened names that project: the host is
--      db.<ref>.supabase.co or the user is postgres.<ref> (the pooler form).
--   3. The session user is postgres or supabase_admin (the review insert guard
--      requires one of them when no user is signed in).
--   4. All 12 migrations are recorded as applied.
--   5. All three Auth users exist exactly once, are email-confirmed, and are not
--      deleted or banned.
--   6. employees, performance_reviews, review_settings, ai_insights and
--      ai_insight_generations are ALL empty, or already hold exactly this
--      dataset (then the script changes nothing and says so).
-- After inserting, it re-reads the tables and refuses (rolling back) unless the
-- stored rows equal the dataset in this file exactly.
--
-- WHAT IT CAN NOT PROVE. SQL running inside the database can not learn which
-- Supabase project it belongs to (the hosted database exposes no project ref).
-- Check 2 therefore verifies the address the CLIENT connected to, which psql
-- reports in its HOST and USER variables. It stops a wrong or mistyped target.
-- It does not stop someone who deliberately connects with a spoofed host name
-- (libpq's hostaddr) and it is only as good as the connection string you used.
-- Compare the project ref in the Dashboard URL with the string above yourself.

\set ON_ERROR_STOP on
\set QUIET on

-- A missing variable ends with an error (non-zero exit status), not a quiet quit.
\if :{?expected_project_ref}
\else
  do $missing$
  begin
    raise exception 'seed-demo refused: pass -v expected_project_ref=<project ref> (see the header of this file).';
  end
  $missing$;
\endif

-- READ COMMITTED is stated, not assumed. Under REPEATABLE READ (which a role or
-- database default could select) the snapshot is taken by the first query and
-- would stay stale after the LOCK TABLE below has waited for a concurrent writer,
-- so the state check could miss that writer's committed rows.
begin isolation level read committed;

-- Nothing below relies on the caller's search_path. Temporary tables are always
-- addressed as pg_temp.<name>, everything else is schema-qualified.
set local search_path = '';

-- Hand psql's view of the connection to the checks below (transaction-local).
select
  pg_catalog.set_config('crystal_seed.operator_ref', :'expected_project_ref', true),
  pg_catalog.set_config('crystal_seed.psql_host', :'HOST', true),
  pg_catalog.set_config('crystal_seed.psql_user', :'USER', true),
  pg_catalog.set_config('crystal_seed.action', 'refuse', true)
\gset ignore_

-- ---------------------------------------------------------------------------
-- The dataset, loaded into temporary tables first so it can be compared with
-- what ends up in the real tables. has_login = "linked to the Auth user with
-- the same email address".
-- ---------------------------------------------------------------------------
create temporary table seed_input_employees (
  id uuid not null,
  has_login boolean not null,
  email text not null,
  name text not null,
  department text not null,
  job_title text not null,
  start_month date not null,
  role public.app_role not null
) on commit drop;

insert into pg_temp.seed_input_employees (id, has_login, email, name, department, job_title, start_month, role)
values
  ('a0000000-0000-4000-8000-000000000001', true, 'marcus.hale@example.com', 'Marcus Hale', 'Operations', 'Head of Operations', '2020-01-01', 'manager'),
  ('e0000000-0000-4000-8000-000000000001', true, 'amara.okafor@example.com', 'Amara Okafor', 'Engineering', 'Senior Engineer', '2024-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000002', true, 'bastian.lindqvist@example.com', 'Bastian Lindqvist', 'Engineering', 'Software Engineer', '2025-03-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000003', false, 'camila.reyes@example.com', 'Camila Reyes', 'Design', 'Product Designer', '2024-05-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000004', false, 'dmitri.vasko@example.com', 'Dmitri Vasko', 'Operations', 'Operations Analyst', '2024-11-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000005', false, 'esme.whitfield@example.com', 'Esme Whitfield', 'Customer Success', 'Customer Success Lead', '2024-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000006', false, 'farid.haddad@example.com', 'Farid Haddad', 'Finance', 'Financial Analyst', '2024-02-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000007', false, 'greta.novak@example.com', 'Greta Novak', 'Engineering', 'Software Engineer', '2026-04-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000008', false, 'hiro.tanabe@example.com', 'Hiro Tanabe', 'Design', 'UX Researcher', '2026-05-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000009', false, 'imani.cole@example.com', 'Imani Cole', 'Operations', 'Operations Coordinator', '2026-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000010', false, 'jonas.eriksen@example.com', 'Jonas Eriksen', 'Customer Success', 'Support Specialist', '2026-03-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000011', false, 'kavya.menon@example.com', 'Kavya Menon', 'Engineering', 'Junior Engineer', '2026-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000012', false, 'lucia.ferraro@example.com', 'Lucia Ferraro', 'Finance', 'Accounts Associate', '2026-09-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000013', false, 'mateo.silva@example.com', 'Mateo Silva', 'Design', 'Visual Designer', '2026-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000014', false, 'nadia.petrov@example.com', 'Nadia Petrov', 'Operations', 'Logistics Coordinator', '2026-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000015', false, 'oliver.brandt@example.com', 'Oliver Brandt', 'Engineering', 'Senior Engineer', '2024-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000016', false, 'priya.raman@example.com', 'Priya Raman', 'Customer Success', 'Customer Success Manager', '2025-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000017', false, 'quentin.dubois@example.com', 'Quentin Dubois', 'Finance', 'Finance Associate', '2025-04-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000018', false, 'rosa.delgado@example.com', 'Rosa Delgado', 'Operations', 'Operations Lead', '2025-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000019', false, 'sven.holmgren@example.com', 'Sven Holmgren', 'Design', 'Design Lead', '2024-10-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000020', false, 'tessa.whitaker@example.com', 'Tessa Whitaker', 'Customer Success', 'Customer Success Manager', '2026-07-01', 'employee');

create temporary table seed_reviews (
  id uuid not null,
  employee_id uuid not null,
  review_month date not null,
  output_quality smallint not null,
  attendance smallint not null,
  teamwork smallint not null,
  feedback text not null,
  reviewer_id uuid not null
) on commit drop;

insert into pg_temp.seed_reviews
  (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
values
  ('d0000000-0000-4000-8000-000001202601', 'e0000000-0000-4000-8000-000000000001', '2026-01-01', 3, 4, 3, 'Here is the feedback for the month. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202602', 'e0000000-0000-4000-8000-000000000001', '2026-02-01', 3, 4, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202603', 'e0000000-0000-4000-8000-000000000001', '2026-03-01', 3, 4, 4, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202604', 'e0000000-0000-4000-8000-000000000001', '2026-04-01', 4, 4, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202605', 'e0000000-0000-4000-8000-000000000001', '2026-05-01', 4, 5, 4, 'Notes from this month''s review. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202606', 'e0000000-0000-4000-8000-000000000001', '2026-06-01', 4, 4, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202607', 'e0000000-0000-4000-8000-000000000001', '2026-07-01', 4, 5, 4, 'Here is the feedback for the month. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202608', 'e0000000-0000-4000-8000-000000000001', '2026-08-01', 4, 5, 5, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202609', 'e0000000-0000-4000-8000-000000000001', '2026-09-01', 5, 5, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202610', 'e0000000-0000-4000-8000-000000000001', '2026-10-01', 4, 5, 5, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202611', 'e0000000-0000-4000-8000-000000000001', '2026-11-01', 5, 5, 5, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000001202612', 'e0000000-0000-4000-8000-000000000001', '2026-12-01', 5, 5, 5, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202601', 'e0000000-0000-4000-8000-000000000002', '2026-01-01', 5, 5, 4, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202602', 'e0000000-0000-4000-8000-000000000002', '2026-02-01', 5, 4, 4, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202603', 'e0000000-0000-4000-8000-000000000002', '2026-03-01', 4, 5, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202604', 'e0000000-0000-4000-8000-000000000002', '2026-04-01', 4, 4, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202605', 'e0000000-0000-4000-8000-000000000002', '2026-05-01', 4, 4, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202606', 'e0000000-0000-4000-8000-000000000002', '2026-06-01', 3, 4, 3, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202607', 'e0000000-0000-4000-8000-000000000002', '2026-07-01', 3, 3, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202608', 'e0000000-0000-4000-8000-000000000002', '2026-08-01', 3, 3, 2, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202609', 'e0000000-0000-4000-8000-000000000002', '2026-09-01', 3, 3, 3, 'Notes from this month''s review. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202610', 'e0000000-0000-4000-8000-000000000002', '2026-10-01', 2, 3, 2, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202611', 'e0000000-0000-4000-8000-000000000002', '2026-11-01', 2, 3, 2, 'Here is the feedback for the month. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000002202612', 'e0000000-0000-4000-8000-000000000002', '2026-12-01', 2, 2, 3, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202601', 'e0000000-0000-4000-8000-000000000003', '2026-01-01', 4, 4, 4, 'Notes from this month''s review. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202602', 'e0000000-0000-4000-8000-000000000003', '2026-02-01', 4, 5, 4, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202603', 'e0000000-0000-4000-8000-000000000003', '2026-03-01', 4, 4, 4, 'Here is the feedback for the month. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202604', 'e0000000-0000-4000-8000-000000000003', '2026-04-01', 5, 4, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202605', 'e0000000-0000-4000-8000-000000000003', '2026-05-01', 4, 4, 4, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202606', 'e0000000-0000-4000-8000-000000000003', '2026-06-01', 4, 4, 5, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202607', 'e0000000-0000-4000-8000-000000000003', '2026-07-01', 4, 4, 4, 'Notes from this month''s review. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202608', 'e0000000-0000-4000-8000-000000000003', '2026-08-01', 4, 5, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202609', 'e0000000-0000-4000-8000-000000000003', '2026-09-01', 4, 4, 4, 'Here is the feedback for the month. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202610', 'e0000000-0000-4000-8000-000000000003', '2026-10-01', 5, 4, 4, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202611', 'e0000000-0000-4000-8000-000000000003', '2026-11-01', 4, 4, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000003202612', 'e0000000-0000-4000-8000-000000000003', '2026-12-01', 4, 4, 4, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202601', 'e0000000-0000-4000-8000-000000000004', '2026-01-01', 2, 5, 3, 'Here is the feedback for the month. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202602', 'e0000000-0000-4000-8000-000000000004', '2026-02-01', 4, 3, 5, 'Notes from this month''s review. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202603', 'e0000000-0000-4000-8000-000000000004', '2026-03-01', 3, 2, 4, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202604', 'e0000000-0000-4000-8000-000000000004', '2026-04-01', 5, 4, 2, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202605', 'e0000000-0000-4000-8000-000000000004', '2026-05-01', 2, 3, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202606', 'e0000000-0000-4000-8000-000000000004', '2026-06-01', 4, 5, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202607', 'e0000000-0000-4000-8000-000000000004', '2026-07-01', 3, 2, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202608', 'e0000000-0000-4000-8000-000000000004', '2026-08-01', 5, 5, 2, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202609', 'e0000000-0000-4000-8000-000000000004', '2026-09-01', 2, 4, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202610', 'e0000000-0000-4000-8000-000000000004', '2026-10-01', 4, 3, 3, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202611', 'e0000000-0000-4000-8000-000000000004', '2026-11-01', 3, 5, 5, 'Notes from this month''s review. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000004202612', 'e0000000-0000-4000-8000-000000000004', '2026-12-01', 4, 2, 3, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202601', 'e0000000-0000-4000-8000-000000000005', '2026-01-01', 3, 4, 3, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202602', 'e0000000-0000-4000-8000-000000000005', '2026-02-01', 3, 3, 4, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202603', 'e0000000-0000-4000-8000-000000000005', '2026-03-01', 3, 4, 3, 'Notes from this month''s review. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202604', 'e0000000-0000-4000-8000-000000000005', '2026-04-01', 4, 3, 3, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202605', 'e0000000-0000-4000-8000-000000000005', '2026-05-01', 3, 3, 3, 'Here is the feedback for the month. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202606', 'e0000000-0000-4000-8000-000000000005', '2026-06-01', 3, 4, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202607', 'e0000000-0000-4000-8000-000000000005', '2026-07-01', 3, 3, 4, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202608', 'e0000000-0000-4000-8000-000000000005', '2026-08-01', 3, 3, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202609', 'e0000000-0000-4000-8000-000000000005', '2026-09-01', 4, 3, 3, 'Notes from this month''s review. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202610', 'e0000000-0000-4000-8000-000000000005', '2026-10-01', 3, 4, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202611', 'e0000000-0000-4000-8000-000000000005', '2026-11-01', 3, 3, 3, 'Here is the feedback for the month. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000005202612', 'e0000000-0000-4000-8000-000000000005', '2026-12-01', 3, 3, 4, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202601', 'e0000000-0000-4000-8000-000000000006', '2026-01-01', 2, 3, 2, 'Notes from this month''s review. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202602', 'e0000000-0000-4000-8000-000000000006', '2026-02-01', 2, 3, 3, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202603', 'e0000000-0000-4000-8000-000000000006', '2026-03-01', 3, 3, 3, 'Here is the feedback for the month. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202604', 'e0000000-0000-4000-8000-000000000006', '2026-04-01', 3, 3, 2, 'Notes from this month''s review. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202605', 'e0000000-0000-4000-8000-000000000006', '2026-05-01', 3, 4, 3, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202606', 'e0000000-0000-4000-8000-000000000006', '2026-06-01', 3, 4, 3, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202607', 'e0000000-0000-4000-8000-000000000006', '2026-07-01', 4, 4, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202608', 'e0000000-0000-4000-8000-000000000006', '2026-08-01', 3, 4, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202609', 'e0000000-0000-4000-8000-000000000006', '2026-09-01', 4, 4, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202610', 'e0000000-0000-4000-8000-000000000006', '2026-10-01', 4, 5, 4, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202611', 'e0000000-0000-4000-8000-000000000006', '2026-11-01', 4, 4, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000006202612', 'e0000000-0000-4000-8000-000000000006', '2026-12-01', 5, 5, 4, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202604', 'e0000000-0000-4000-8000-000000000007', '2026-04-01', 2, 3, 3, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202605', 'e0000000-0000-4000-8000-000000000007', '2026-05-01', 3, 3, 3, 'Notes from this month''s review. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202606', 'e0000000-0000-4000-8000-000000000007', '2026-06-01', 3, 3, 4, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202607', 'e0000000-0000-4000-8000-000000000007', '2026-07-01', 3, 4, 4, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202608', 'e0000000-0000-4000-8000-000000000007', '2026-08-01', 4, 3, 4, 'Notes from this month''s review. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202609', 'e0000000-0000-4000-8000-000000000007', '2026-09-01', 4, 4, 4, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202610', 'e0000000-0000-4000-8000-000000000007', '2026-10-01', 4, 4, 5, 'Here is the feedback for the month. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202611', 'e0000000-0000-4000-8000-000000000007', '2026-11-01', 4, 5, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000007202612', 'e0000000-0000-4000-8000-000000000007', '2026-12-01', 5, 4, 5, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202605', 'e0000000-0000-4000-8000-000000000008', '2026-05-01', 4, 4, 5, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202606', 'e0000000-0000-4000-8000-000000000008', '2026-06-01', 4, 5, 4, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202607', 'e0000000-0000-4000-8000-000000000008', '2026-07-01', 5, 4, 4, 'Notes from this month''s review. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202608', 'e0000000-0000-4000-8000-000000000008', '2026-08-01', 4, 4, 4, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202609', 'e0000000-0000-4000-8000-000000000008', '2026-09-01', 5, 5, 4, 'Here is the feedback for the month. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202610', 'e0000000-0000-4000-8000-000000000008', '2026-10-01', 4, 4, 5, 'Notes from this month''s review. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202611', 'e0000000-0000-4000-8000-000000000008', '2026-11-01', 4, 5, 5, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000008202612', 'e0000000-0000-4000-8000-000000000008', '2026-12-01', 5, 4, 4, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202607', 'e0000000-0000-4000-8000-000000000009', '2026-07-01', 4, 4, 4, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202608', 'e0000000-0000-4000-8000-000000000009', '2026-08-01', 4, 4, 3, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202609', 'e0000000-0000-4000-8000-000000000009', '2026-09-01', 3, 4, 3, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202610', 'e0000000-0000-4000-8000-000000000009', '2026-10-01', 3, 3, 3, 'Notes from this month''s review. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202611', 'e0000000-0000-4000-8000-000000000009', '2026-11-01', 2, 3, 3, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000009202612', 'e0000000-0000-4000-8000-000000000009', '2026-12-01', 2, 2, 3, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202603', 'e0000000-0000-4000-8000-000000000010', '2026-03-01', 3, 5, 2, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202604', 'e0000000-0000-4000-8000-000000000010', '2026-04-01', 4, 3, 4, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202605', 'e0000000-0000-4000-8000-000000000010', '2026-05-01', 2, 4, 3, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202606', 'e0000000-0000-4000-8000-000000000010', '2026-06-01', 5, 3, 4, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202607', 'e0000000-0000-4000-8000-000000000010', '2026-07-01', 3, 2, 5, 'Notes from this month''s review. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202608', 'e0000000-0000-4000-8000-000000000010', '2026-08-01', 4, 4, 2, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202609', 'e0000000-0000-4000-8000-000000000010', '2026-09-01', 3, 5, 4, 'Here is the feedback for the month. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202610', 'e0000000-0000-4000-8000-000000000010', '2026-10-01', 5, 3, 3, 'Notes from this month''s review. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202611', 'e0000000-0000-4000-8000-000000000010', '2026-11-01', 2, 4, 5, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period. We discussed how the workload was shared across the team. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000010202612', 'e0000000-0000-4000-8000-000000000010', '2026-12-01', 4, 3, 3, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000011202608', 'e0000000-0000-4000-8000-000000000011', '2026-08-01', 2, 3, 2, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000011202609', 'e0000000-0000-4000-8000-000000000011', '2026-09-01', 3, 3, 3, 'Here is the feedback for the month. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000011202610', 'e0000000-0000-4000-8000-000000000011', '2026-10-01', 3, 4, 3, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000011202611', 'e0000000-0000-4000-8000-000000000011', '2026-11-01', 4, 4, 4, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000011202612', 'e0000000-0000-4000-8000-000000000011', '2026-12-01', 4, 4, 5, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000012202609', 'e0000000-0000-4000-8000-000000000012', '2026-09-01', 2, 3, 2, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000012202610', 'e0000000-0000-4000-8000-000000000012', '2026-10-01', 2, 2, 3, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000012202611', 'e0000000-0000-4000-8000-000000000012', '2026-11-01', 3, 2, 2, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000012202612', 'e0000000-0000-4000-8000-000000000012', '2026-12-01', 2, 3, 2, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202601', 'e0000000-0000-4000-8000-000000000015', '2026-01-01', 4, 4, 4, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202602', 'e0000000-0000-4000-8000-000000000015', '2026-02-01', 4, 5, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202603', 'e0000000-0000-4000-8000-000000000015', '2026-03-01', 3, 4, 4, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202605', 'e0000000-0000-4000-8000-000000000015', '2026-05-01', 3, 4, 3, 'Notes from this month''s review. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202606', 'e0000000-0000-4000-8000-000000000015', '2026-06-01', 3, 3, 3, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202608', 'e0000000-0000-4000-8000-000000000015', '2026-08-01', 3, 4, 3, 'Here is the feedback for the month. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202609', 'e0000000-0000-4000-8000-000000000015', '2026-09-01', 4, 4, 3, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202610', 'e0000000-0000-4000-8000-000000000015', '2026-10-01', 4, 4, 4, 'Summary of this month''s conversation. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202611', 'e0000000-0000-4000-8000-000000000015', '2026-11-01', 4, 5, 4, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000015202612', 'e0000000-0000-4000-8000-000000000015', '2026-12-01', 5, 4, 5, 'Notes from this month''s review. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202603', 'e0000000-0000-4000-8000-000000000016', '2026-03-01', 3, 2, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202604', 'e0000000-0000-4000-8000-000000000016', '2026-04-01', 3, 3, 3, 'Notes from this month''s review. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202605', 'e0000000-0000-4000-8000-000000000016', '2026-05-01', 4, 3, 3, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202607', 'e0000000-0000-4000-8000-000000000016', '2026-07-01', 4, 4, 3, 'Here is the feedback for the month. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202608', 'e0000000-0000-4000-8000-000000000016', '2026-08-01', 4, 4, 4, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202610', 'e0000000-0000-4000-8000-000000000016', '2026-10-01', 3, 4, 4, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202611', 'e0000000-0000-4000-8000-000000000016', '2026-11-01', 4, 4, 4, 'Here is the feedback for the month. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000016202612', 'e0000000-0000-4000-8000-000000000016', '2026-12-01', 5, 4, 4, 'Sample feedback for the month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202601', 'e0000000-0000-4000-8000-000000000017', '2026-01-01', 3, 3, 3, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202604', 'e0000000-0000-4000-8000-000000000017', '2026-04-01', 3, 3, 2, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202605', 'e0000000-0000-4000-8000-000000000017', '2026-05-01', 2, 3, 3, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202606', 'e0000000-0000-4000-8000-000000000017', '2026-06-01', 3, 3, 3, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202607', 'e0000000-0000-4000-8000-000000000017', '2026-07-01', 3, 4, 3, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202608', 'e0000000-0000-4000-8000-000000000017', '2026-08-01', 3, 4, 4, 'Notes from this month''s review. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202609', 'e0000000-0000-4000-8000-000000000017', '2026-09-01', 4, 4, 3, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202610', 'e0000000-0000-4000-8000-000000000017', '2026-10-01', 4, 4, 4, 'Here is the feedback for the month. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000017202612', 'e0000000-0000-4000-8000-000000000017', '2026-12-01', 4, 5, 4, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202605', 'e0000000-0000-4000-8000-000000000018', '2026-05-01', 5, 4, 5, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202606', 'e0000000-0000-4000-8000-000000000018', '2026-06-01', 4, 4, 5, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202608', 'e0000000-0000-4000-8000-000000000018', '2026-08-01', 4, 5, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202609', 'e0000000-0000-4000-8000-000000000018', '2026-09-01', 4, 4, 4, 'Notes from this month''s review. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202610', 'e0000000-0000-4000-8000-000000000018', '2026-10-01', 5, 4, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202611', 'e0000000-0000-4000-8000-000000000018', '2026-11-01', 4, 5, 5, 'Here is the feedback for the month. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000018202612', 'e0000000-0000-4000-8000-000000000018', '2026-12-01', 5, 5, 4, 'Notes from this month''s review. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202601', 'e0000000-0000-4000-8000-000000000019', '2026-01-01', 3, 3, 4, 'Here is the feedback for the month. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202602', 'e0000000-0000-4000-8000-000000000019', '2026-02-01', 4, 3, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202603', 'e0000000-0000-4000-8000-000000000019', '2026-03-01', 3, 4, 3, 'Summary of this month''s conversation. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202604', 'e0000000-0000-4000-8000-000000000019', '2026-04-01', 4, 4, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202605', 'e0000000-0000-4000-8000-000000000019', '2026-05-01', 4, 3, 4, 'Notes from this month''s review. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202606', 'e0000000-0000-4000-8000-000000000019', '2026-06-01', 4, 4, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202607', 'e0000000-0000-4000-8000-000000000019', '2026-07-01', 4, 4, 5, 'Here is the feedback for the month. We talked about the priorities that are coming up next month. We looked at the goals that were set at the start of the period. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202608', 'e0000000-0000-4000-8000-000000000019', '2026-08-01', 4, 5, 4, 'Notes from this month''s review. We looked at the goals that were set at the start of the period.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202609', 'e0000000-0000-4000-8000-000000000019', '2026-09-01', 4, 4, 4, 'Summary of this month''s conversation. We discussed how the workload was shared across the team. We went through the tasks and projects that were active this month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202610', 'e0000000-0000-4000-8000-000000000019', '2026-10-01', 5, 4, 4, 'Here is the feedback for the month. We went through the tasks and projects that were active this month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000019202611', 'e0000000-0000-4000-8000-000000000019', '2026-11-01', 4, 4, 5, 'Reviewed this month''s tasks.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000020202607', 'e0000000-0000-4000-8000-000000000020', '2026-07-01', 3, 3, 3, 'Summary of this month''s conversation. We went through the tasks and projects that were active this month. We talked about the priorities that are coming up next month. This is placeholder text for the synthetic demo.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000020202608', 'e0000000-0000-4000-8000-000000000020', '2026-08-01', 3, 4, 3, 'Here is the feedback for the month. We talked about the priorities that are coming up next month.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000020202610', 'e0000000-0000-4000-8000-000000000020', '2026-10-01', 4, 3, 4, 'Covered this month''s priorities.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000020202611', 'e0000000-0000-4000-8000-000000000020', '2026-11-01', 3, 3, 4, 'Summary of this month''s conversation. We discussed how the workload was shared across the team.', 'a0000000-0000-4000-8000-000000000001'),
  ('d0000000-0000-4000-8000-000020202612', 'e0000000-0000-4000-8000-000000000020', '2026-12-01', 4, 4, 4, 'Discussed this month''s work.', 'a0000000-0000-4000-8000-000000000001');

-- ---------------------------------------------------------------------------
-- Checks 1 to 5: target, privileges, schema and Auth users. Nothing is written.
-- ---------------------------------------------------------------------------
do $preflight$
declare
  c_ref constant text := 'mwttntymcrrfbktgjglb';
  c_migrations constant text[] := array[
    '20261217164545', '20261217164547', '20261217164549', '20261217165648',
    '20261218090000', '20261218090100', '20261218090200', '20261218090300',
    '20261218090400', '20261218090500', '20261219090000', '20261220090000'
  ];
  c_emails constant text[] := array[
    'marcus.hale@example.com', 'amara.okafor@example.com', 'bastian.lindqvist@example.com'
  ];
  v_operator_ref text := pg_catalog.current_setting('crystal_seed.operator_ref');
  v_host text := pg_catalog.current_setting('crystal_seed.psql_host');
  v_user text := pg_catalog.current_setting('crystal_seed.psql_user');
  v_missing text[];
  v_email text;
  v_count integer;
  v_problem text;
begin
  -- 1. The operator named this project.
  if v_operator_ref is distinct from c_ref then
    raise exception 'seed-demo refused: expected_project_ref does not match the project this script is for.'
      using errcode = '28000';
  end if;

  -- 2. The connection psql opened names this project.
  if v_host is distinct from ('db.' || c_ref || '.supabase.co')
     and v_user is distinct from ('postgres.' || c_ref) then
    raise exception 'seed-demo refused: this connection does not name project % (psql host and user do not match).', c_ref
      using errcode = '28000',
            hint = 'Connect with host db.<ref>.supabase.co, or with the user postgres.<ref> through the pooler.';
  end if;

  -- 3. The review insert guard only accepts these two as the "no signed-in user" path.
  if session_user not in ('postgres', 'supabase_admin') then
    raise exception 'seed-demo refused: connect as the postgres role (session user is %).', session_user
      using errcode = '42501';
  end if;

  -- 4. The schema is there: all 12 migrations recorded as applied.
  if pg_catalog.to_regclass('supabase_migrations.schema_migrations') is null then
    raise exception 'seed-demo refused: supabase_migrations.schema_migrations does not exist, so the migrations have not been applied with the Supabase CLI.'
      using errcode = '55000';
  end if;
  select pg_catalog.array_agg(m order by m)
    into v_missing
  from pg_catalog.unnest(c_migrations) as m
  where not exists (
    select 1 from supabase_migrations.schema_migrations as s where s.version = m
  );
  if v_missing is not null then
    raise exception 'seed-demo refused: migrations not applied: %', v_missing
      using errcode = '55000';
  end if;
  if pg_catalog.to_regclass('public.employees') is null
     or pg_catalog.to_regclass('public.performance_reviews') is null
     or pg_catalog.to_regclass('public.review_settings') is null
     or pg_catalog.to_regclass('public.ai_insights') is null
     or pg_catalog.to_regclass('public.ai_insight_generations') is null then
    raise exception 'seed-demo refused: an expected application table is missing.'
      using errcode = '55000';
  end if;

  -- 5. The three Auth users: each exactly once, confirmed, not deleted, not banned.
  foreach v_email in array c_emails loop
    select pg_catalog.count(*) into v_count
    from auth.users as u
    where pg_catalog.lower(u.email) = v_email;
    if v_count = 0 then
      raise exception 'seed-demo refused: Auth user % does not exist. Create it in the Dashboard first.', v_email
        using errcode = '23503';
    elsif v_count > 1 then
      raise exception 'seed-demo refused: Auth user % exists % times.', v_email, v_count
        using errcode = '23505';
    end if;

    select case
             when u.email_confirmed_at is null then 'is not email-confirmed'
             when u.deleted_at is not null then 'is deleted'
             when u.banned_until is not null and u.banned_until > pg_catalog.clock_timestamp() then 'is banned'
           end
      into v_problem
    from auth.users as u
    where pg_catalog.lower(u.email) = v_email;
    if v_problem is not null then
      raise exception 'seed-demo refused: Auth user % %.', v_email, v_problem
        using errcode = '55000';
    end if;
  end loop;
end
$preflight$;

-- The dataset with each login resolved from auth.users by email (check 5 has
-- proved each of the three matches exactly one user).
create temporary table seed_employees on commit drop as
select
  i.id,
  case when i.has_login then (
    select u.id from auth.users as u where pg_catalog.lower(u.email) = i.email
  ) end as auth_user_id,
  i.email, i.name, i.department, i.job_title, i.start_month, i.role
from pg_temp.seed_input_employees as i;

-- ---------------------------------------------------------------------------
-- Check 6: classify what the target already holds. Nothing is written.
--   all empty            -> action 'insert'
--   exactly this dataset -> action 'unchanged' (a safe repeat run)
--   anything else        -> refuse
-- ---------------------------------------------------------------------------
-- Lock every table the checks below read or the inserts write, BEFORE reading
-- any of them. EXCLUSIVE lets readers continue but makes writers wait, so nobody
-- can slip a row in between the state check and the commit. The tables are
-- listed in one fixed (alphabetical) order, and LOCK takes them in that order,
-- so two runs of this script can not deadlock each other.
lock table
  public.ai_insight_generations,
  public.ai_insights,
  public.employees,
  public.performance_reviews,
  public.review_settings
  in exclusive mode;

do $state$
declare
  v_employees bigint := (select pg_catalog.count(*) from public.employees);
  v_reviews bigint := (select pg_catalog.count(*) from public.performance_reviews);
  v_settings bigint := (select pg_catalog.count(*) from public.review_settings);
  v_insights bigint := (select pg_catalog.count(*) from public.ai_insights);
  v_generations bigint := (select pg_catalog.count(*) from public.ai_insight_generations);
  v_same boolean;
begin
  if v_employees = 0 and v_reviews = 0 and v_settings = 0 and v_insights = 0 and v_generations = 0 then
    perform pg_catalog.set_config('crystal_seed.action', 'insert', true);
    return;
  end if;

  v_same :=
    v_insights = 0 and v_generations = 0
    and v_settings = 1
    and exists (
      select 1 from public.review_settings as s
      where s.id and s.period_start = date '2026-01-01' and s.reference_month = date '2026-12-01'
    )
    and v_employees = (select pg_catalog.count(*) from pg_temp.seed_employees)
    and v_reviews = (select pg_catalog.count(*) from pg_temp.seed_reviews)
    and not exists (
      (select e.id, e.auth_user_id, e.email, e.name, e.department, e.job_title, e.start_month, e.role from public.employees as e
       except
       select s.id, s.auth_user_id, s.email, s.name, s.department, s.job_title, s.start_month, s.role from pg_temp.seed_employees as s)
      union all
      (select s.id, s.auth_user_id, s.email, s.name, s.department, s.job_title, s.start_month, s.role from pg_temp.seed_employees as s
       except
       select e.id, e.auth_user_id, e.email, e.name, e.department, e.job_title, e.start_month, e.role from public.employees as e)
    )
    and not exists (
      (select r.id, r.employee_id, r.review_month, r.output_quality, r.attendance, r.teamwork, r.feedback, r.reviewer_id from public.performance_reviews as r
       except
       select s.id, s.employee_id, s.review_month, s.output_quality, s.attendance, s.teamwork, s.feedback, s.reviewer_id from pg_temp.seed_reviews as s)
      union all
      (select s.id, s.employee_id, s.review_month, s.output_quality, s.attendance, s.teamwork, s.feedback, s.reviewer_id from pg_temp.seed_reviews as s
       except
       select r.id, r.employee_id, r.review_month, r.output_quality, r.attendance, r.teamwork, r.feedback, r.reviewer_id from public.performance_reviews as r)
    );

  if v_same then
    perform pg_catalog.set_config('crystal_seed.action', 'unchanged', true);
    return;
  end if;

  raise exception 'seed-demo refused: the target already holds application data that is not exactly this dataset (employees %, reviews %, review_settings %, ai_insights %, ai_insight_generations %). Nothing was changed.',
    v_employees, v_reviews, v_settings, v_insights, v_generations
    using errcode = '55000';
end
$state$;

-- ---------------------------------------------------------------------------
-- The writes. Each one inserts nothing unless check 6 chose 'insert'.
-- Order matters: reviews reference employees, and the review insert guard
-- reads review_settings and the employees' roles and start months.
-- ---------------------------------------------------------------------------
insert into public.review_settings (period_start, reference_month)
select date '2026-01-01', date '2026-12-01'
where pg_catalog.current_setting('crystal_seed.action') = 'insert';

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role)
select s.id, s.auth_user_id, s.email, s.name, s.department, s.job_title, s.start_month, s.role
from pg_temp.seed_employees as s
where pg_catalog.current_setting('crystal_seed.action') = 'insert'
order by s.id;

insert into public.performance_reviews
  (id, employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select s.id, s.employee_id, s.review_month, s.output_quality, s.attendance, s.teamwork, s.feedback, s.reviewer_id
from pg_temp.seed_reviews as s
where pg_catalog.current_setting('crystal_seed.action') = 'insert'
order by s.id;

-- ---------------------------------------------------------------------------
-- Verify the result. A mismatch raises, and the whole transaction rolls back.
-- ---------------------------------------------------------------------------
do $verify$
declare
  c_emails constant text[] := array[
    'marcus.hale@example.com', 'amara.okafor@example.com', 'bastian.lindqvist@example.com'
  ];
  v_action text := pg_catalog.current_setting('crystal_seed.action');
  v_n bigint;
begin
  if v_action not in ('insert', 'unchanged') then
    raise exception 'seed-demo internal error: no decision was recorded (action=%).', v_action;
  end if;

  if (select pg_catalog.count(*) from public.review_settings) <> 1
     or not exists (
       select 1 from public.review_settings as s
       where s.id and s.period_start = date '2026-01-01' and s.reference_month = date '2026-12-01'
     ) then
    raise exception 'seed-demo verification failed: review_settings is not the single expected row.';
  end if;

  select pg_catalog.count(*) into v_n from public.employees;
  if v_n <> 21 then
    raise exception 'seed-demo verification failed: expected 21 employees, found %.', v_n;
  end if;
  select pg_catalog.count(*) into v_n from public.employees where role = 'manager';
  if v_n <> 1 then
    raise exception 'seed-demo verification failed: expected 1 manager, found %.', v_n;
  end if;
  select pg_catalog.count(*) into v_n from public.employees where role = 'employee';
  if v_n <> 20 then
    raise exception 'seed-demo verification failed: expected 20 employees with role employee, found %.', v_n;
  end if;

  select pg_catalog.count(*) into v_n from public.performance_reviews;
  if v_n <> 164 then
    raise exception 'seed-demo verification failed: expected 164 reviews, found %.', v_n;
  end if;

  -- Exactly the dataset in this file, both directions.
  if exists (
       (select e.id, e.auth_user_id, e.email, e.name, e.department, e.job_title, e.start_month, e.role from public.employees as e
        except
        select s.id, s.auth_user_id, s.email, s.name, s.department, s.job_title, s.start_month, s.role from pg_temp.seed_employees as s)
       union all
       (select s.id, s.auth_user_id, s.email, s.name, s.department, s.job_title, s.start_month, s.role from pg_temp.seed_employees as s
        except
        select e.id, e.auth_user_id, e.email, e.name, e.department, e.job_title, e.start_month, e.role from public.employees as e)
     ) then
    raise exception 'seed-demo verification failed: stored employees differ from the dataset.';
  end if;
  if exists (
       (select r.id, r.employee_id, r.review_month, r.output_quality, r.attendance, r.teamwork, r.feedback, r.reviewer_id from public.performance_reviews as r
        except
        select s.id, s.employee_id, s.review_month, s.output_quality, s.attendance, s.teamwork, s.feedback, s.reviewer_id from pg_temp.seed_reviews as s)
       union all
       (select s.id, s.employee_id, s.review_month, s.output_quality, s.attendance, s.teamwork, s.feedback, s.reviewer_id from pg_temp.seed_reviews as s
        except
        select r.id, r.employee_id, r.review_month, r.output_quality, r.attendance, r.teamwork, r.feedback, r.reviewer_id from public.performance_reviews as r)
     ) then
    raise exception 'seed-demo verification failed: stored reviews differ from the dataset.';
  end if;

  -- Auth links: exactly the three expected emails are linked, each to the Auth user with that email.
  select pg_catalog.count(*) into v_n from public.employees where auth_user_id is not null;
  if v_n <> 3 then
    raise exception 'seed-demo verification failed: expected 3 employees with a login, found %.', v_n;
  end if;
  select pg_catalog.count(*) into v_n
  from public.employees as e
  join auth.users as u on u.id = e.auth_user_id and pg_catalog.lower(u.email) = e.email
  where e.email = any (c_emails);
  if v_n <> 3 then
    raise exception 'seed-demo verification failed: the Auth links do not match the expected emails.';
  end if;
  if not exists (
       select 1 from public.employees as e
       where e.email = 'marcus.hale@example.com' and e.role = 'manager' and e.auth_user_id is not null
     ) then
    raise exception 'seed-demo verification failed: Marcus Hale is not the linked manager.';
  end if;

  -- This script never creates insights or runs.
  if exists (select 1 from public.ai_insights) or exists (select 1 from public.ai_insight_generations) then
    raise exception 'seed-demo verification failed: insight tables are not empty.';
  end if;

  if v_action = 'insert' then
    raise notice 'seed-demo: inserted 1 review_settings row, 21 employees, 164 reviews, 3 Auth links. Verified.';
  else
    raise notice 'seed-demo: the target already holds exactly this dataset. Nothing was changed. Verified.';
  end if;
end
$verify$;

commit;

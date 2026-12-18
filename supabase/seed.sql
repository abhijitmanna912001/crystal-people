-- Local seed data for Crystal People. SYNTHETIC DATA ONLY.
--
-- Generated once from src/test/fixtures/employees.ts and
-- src/test/fixtures/reviews.ts, then committed. Every person, email and
-- sentence is invented; all addresses use example.com (reserved for
-- documentation), so none can belong to a real person.
--
-- Runs after the migrations on `supabase start` and `supabase db reset`, as the
-- database administrator (so RLS does not apply), but the guard triggers do:
-- every review below respects the review window and the role rules.
--
-- LOCAL ONLY. This file creates login accounts with a publicly documented
-- password. It is never run against a hosted project: `supabase db push` does
-- not run seed.sql, and the guard below refuses to run when any real (not
-- example.com) account exists. Hosted demo accounts are a separate, manual,
-- explicitly approved task.
--
-- Fixed UUIDs, so tests can refer to the same rows every time:
--   manager Marcus Hale          a0000000-0000-4000-8000-000000000001
--   employee emp-0NN             e0000000-0000-4000-8000-0000000000NN
--   review for emp-0NN, YYYY-MM  d0000000-0000-4000-8000-000NNNYYYYMM
--   login accounts               f0000000-0000-4000-8000-00000000000{1,2,3}
--
-- Local demo logins (the password is the same for all three):
--   marcus.hale@example.com        manager
--   amara.okafor@example.com       employee (emp-001)
--   bastian.lindqvist@example.com  employee (emp-002)
--   password: crystal-demo-2026
-- The other 18 employees deliberately have no login.

-- Refuse to run anywhere that holds real accounts.
do $guard$
begin
  if exists (select 1 from auth.users where email is distinct from null and email not like '%@example.com') then
    raise exception 'seed.sql refused to run: auth.users contains a non-example.com account. This seed is for the local stack only.';
  end if;
end
$guard$;

-- ---------------------------------------------------------------------------
-- Review window: January to December 2026.
-- ---------------------------------------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01');

-- ---------------------------------------------------------------------------
-- Login accounts (Supabase Auth): three, all confirmed, email + password.
-- ---------------------------------------------------------------------------
do $accounts$
declare
  v_password constant text := 'crystal-demo-2026'; -- PUBLIC, synthetic, local-only
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, reauthentication_token, phone_change, phone_change_token
  )
  select
    '00000000-0000-0000-0000-000000000000'::uuid, u.id, 'authenticated', 'authenticated', u.email,
    extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', ''
  from (values
    ('f0000000-0000-4000-8000-000000000001'::uuid, 'marcus.hale@example.com'),
    ('f0000000-0000-4000-8000-000000000002'::uuid, 'amara.okafor@example.com'),
    ('f0000000-0000-4000-8000-000000000003'::uuid, 'bastian.lindqvist@example.com')
  ) as u(id, email);

  insert into auth.identities (
    id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
  )
  select
    gen_random_uuid(), u.id, u.id::text, 'email',
    jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false),
    now(), now(), now()
  from auth.users as u
  where u.email in ('marcus.hale@example.com', 'amara.okafor@example.com', 'bastian.lindqvist@example.com');
end
$accounts$;

-- ---------------------------------------------------------------------------
-- People: 1 manager and 20 employees. Only three have a login (auth_user_id).
-- ---------------------------------------------------------------------------
insert into public.employees
  (id, auth_user_id, email, name, department, job_title, start_month, role)
values
  ('a0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001'::uuid, 'marcus.hale@example.com', 'Marcus Hale', 'Operations', 'Head of Operations', '2020-01-01', 'manager'),
  ('e0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000002'::uuid, 'amara.okafor@example.com', 'Amara Okafor', 'Engineering', 'Senior Engineer', '2024-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000003'::uuid, 'bastian.lindqvist@example.com', 'Bastian Lindqvist', 'Engineering', 'Software Engineer', '2025-03-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000003', null, 'camila.reyes@example.com', 'Camila Reyes', 'Design', 'Product Designer', '2024-05-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000004', null, 'dmitri.vasko@example.com', 'Dmitri Vasko', 'Operations', 'Operations Analyst', '2024-11-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000005', null, 'esme.whitfield@example.com', 'Esme Whitfield', 'Customer Success', 'Customer Success Lead', '2024-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000006', null, 'farid.haddad@example.com', 'Farid Haddad', 'Finance', 'Financial Analyst', '2024-02-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000007', null, 'greta.novak@example.com', 'Greta Novak', 'Engineering', 'Software Engineer', '2026-04-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000008', null, 'hiro.tanabe@example.com', 'Hiro Tanabe', 'Design', 'UX Researcher', '2026-05-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000009', null, 'imani.cole@example.com', 'Imani Cole', 'Operations', 'Operations Coordinator', '2026-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000010', null, 'jonas.eriksen@example.com', 'Jonas Eriksen', 'Customer Success', 'Support Specialist', '2026-03-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000011', null, 'kavya.menon@example.com', 'Kavya Menon', 'Engineering', 'Junior Engineer', '2026-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000012', null, 'lucia.ferraro@example.com', 'Lucia Ferraro', 'Finance', 'Accounts Associate', '2026-09-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000013', null, 'mateo.silva@example.com', 'Mateo Silva', 'Design', 'Visual Designer', '2026-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000014', null, 'nadia.petrov@example.com', 'Nadia Petrov', 'Operations', 'Logistics Coordinator', '2026-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000015', null, 'oliver.brandt@example.com', 'Oliver Brandt', 'Engineering', 'Senior Engineer', '2024-12-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000016', null, 'priya.raman@example.com', 'Priya Raman', 'Customer Success', 'Customer Success Manager', '2025-07-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000017', null, 'quentin.dubois@example.com', 'Quentin Dubois', 'Finance', 'Finance Associate', '2025-04-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000018', null, 'rosa.delgado@example.com', 'Rosa Delgado', 'Operations', 'Operations Lead', '2025-08-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000019', null, 'sven.holmgren@example.com', 'Sven Holmgren', 'Design', 'Design Lead', '2024-10-01', 'employee'),
  ('e0000000-0000-4000-8000-000000000020', null, 'tessa.whitaker@example.com', 'Tessa Whitaker', 'Customer Success', 'Customer Success Manager', '2026-07-01', 'employee');

-- ---------------------------------------------------------------------------
-- Monthly reviews: 164. Gaps, mid-year joiners and the pending
-- December 2026 reviews are preserved (a missing month is simply a missing row).
-- reviewer_id is named here because there is no signed-in user during seeding;
-- the insert guard still verifies it is a manager.
-- ---------------------------------------------------------------------------
insert into public.performance_reviews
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

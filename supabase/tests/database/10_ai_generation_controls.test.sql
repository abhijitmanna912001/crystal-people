-- AI insights, part 6: cost controls and generation status.
-- Run with: npx supabase test db   (local stack only)
--
-- start_ai_generation decides, in one transaction, whether a run may start:
-- a dead run is recovered, a live one blocks, the cooldown and the daily cap are
-- counted over every run (failed ones too), and the numbers come from the caller.
-- get_ai_generation_status and get_ai_insight_currency are manager-only reads.
--
-- Synthetic fixtures (rolled back at the end):
--   M manager (login)  M2 manager   A employee (login)   E1..E6 employees
create extension if not exists pgtap with schema extensions;
begin;
select plan(58);
-- ---- fixtures (as postgres) --------------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.a@example.com', '{}', '{}');
insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', null, 'pgtap.manager2@example.com', 'PgTap Manager Two', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.a@example.com', 'PgTap A', 'Engineering', 'Engineer', '2025-01-01', 'employee');
insert into public.employees (id, email, name, department, job_title, start_month, role)
select ('bbbbbbbb-0000-4000-8000-0000000000' || n)::uuid, 'pgtap.e' || n || '@example.com', 'PgTap E' || n,
       'Engineering', 'Engineer', '2025-01-01', 'employee'
from unnest(array['11', '12', '13', '14', '15', '16']) as n;
insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select 'bbbbbbbb-0000-4000-8000-000000000003', m, 3, 3, 3, 'review ' || to_char(m, 'YYYY-MM'), 'bbbbbbbb-0000-4000-8000-000000000001'
from (values (date '2026-01-01'), (date '2026-02-01')) as t (m);
-- A helper that reads the answer as one text.
create function pg_temp.start_run(p_employee uuid, p_manager uuid, p_cooldown int default 60, p_cap int default 30, p_stale int default 180)
returns text language sql as $$
  select s.outcome || ':' || coalesce(s.retry_after_seconds::text, '-') || ':' || (s.run_id is not null)::text || ':' || (s.recovered_run_id is not null)::text
  from public.start_ai_generation(p_employee, p_manager, p_cooldown, p_cap, p_stale) as s
$$;
grant execute on function pg_temp.start_run(uuid, uuid, int, int, int) to service_role;
-- ===========================================================================
-- Privileges
-- ===========================================================================
select ok(has_function_privilege('service_role', 'public.start_ai_generation(uuid, uuid, integer, integer, integer)', 'EXECUTE'),
  'service_role can execute start_ai_generation');
select ok(not has_function_privilege('authenticated', 'public.start_ai_generation(uuid, uuid, integer, integer, integer)', 'EXECUTE'),
  'authenticated can not execute start_ai_generation');
select ok(not has_function_privilege('anon', 'public.start_ai_generation(uuid, uuid, integer, integer, integer)', 'EXECUTE'),
  'anon can not execute start_ai_generation');
select ok(has_function_privilege('authenticated', 'public.get_ai_generation_status(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_ai_generation_status(uuid)', 'EXECUTE'),
  'get_ai_generation_status: signed-in only (the function refuses non-managers)');
select ok(has_function_privilege('authenticated', 'public.get_ai_insight_currency(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.get_ai_insight_currency(uuid)', 'EXECUTE'),
  'get_ai_insight_currency: signed-in only (the function refuses non-managers)');
-- ===========================================================================
-- start_ai_generation, as the service role
-- ===========================================================================
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000001'), 'started:-:true:false',
  'a first run starts');
select is((select count(*)::int from public.ai_insight_generations where employee_id = 'bbbbbbbb-0000-4000-8000-000000000011' and status = 'running'), 1,
  'and it is recorded as running');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000001'), 'in_progress:-:false:false',
  'a second request while it runs is "in progress", and starts nothing');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000002'), 'in_progress:-:false:false',
  'another manager asking for the same employee gets "in progress" too');
select is((select count(*)::int from public.ai_insight_generations where employee_id = 'bbbbbbbb-0000-4000-8000-000000000011'), 1,
  'still exactly one run');
-- The run fails: the cooldown still applies, from its start.
select lives_ok($q$update public.ai_insight_generations set status = 'failed', error_code = 'upstream_unavailable' where employee_id = 'bbbbbbbb-0000-4000-8000-000000000011'$q$,
  'the run is marked failed');
select matches(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000001'), '^cooldown:([1-9]|[1-5][0-9]|60):false:false$',
  'a failed run still counts: the cooldown applies, with a wait between 1 and 60 seconds');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000001', 0), 'started:-:true:false',
  'with no cooldown the next run may start (cooldown 0 is the lowest value the function accepts)');
-- Cooldown boundaries use the run's age.
reset role;
insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at) values
  ('bbbbbbbb-0000-4000-8000-000000000012', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'http_5xx', now() - interval '59 seconds'),
  ('bbbbbbbb-0000-4000-8000-000000000013', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'http_5xx', now() - interval '61 seconds');
set local role service_role;
select matches(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000012', 'bbbbbbbb-0000-4000-8000-000000000001'), '^cooldown:[1-2]:false:false$',
  'a run 59 seconds ago still blocks (about 1 second to wait)');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000013', 'bbbbbbbb-0000-4000-8000-000000000001'), 'started:-:true:false',
  'a run 61 seconds ago does not');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000014', 'bbbbbbbb-0000-4000-8000-000000000001'), 'started:-:true:false',
  'the cooldown is per employee: another employee is unaffected');
-- Stale-run recovery.
reset role;
insert into public.ai_insight_generations (id, employee_id, requested_by, status, created_at) values
  ('dddddddd-0000-4000-8000-0000000000d1', 'bbbbbbbb-0000-4000-8000-000000000015', 'bbbbbbbb-0000-4000-8000-000000000001', 'running', now() - interval '179 seconds'),
  ('dddddddd-0000-4000-8000-0000000000d2', 'bbbbbbbb-0000-4000-8000-000000000016', 'bbbbbbbb-0000-4000-8000-000000000001', 'running', now() - interval '181 seconds');
set local role service_role;
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000015', 'bbbbbbbb-0000-4000-8000-000000000001'), 'in_progress:-:false:false',
  'a run 179 seconds old is still presumed alive');
select is((select status::text from public.ai_insight_generations where id = 'dddddddd-0000-4000-8000-0000000000d1'), 'running',
  'and is left alone');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000016', 'bbbbbbbb-0000-4000-8000-000000000001'), 'started:-:true:true',
  'a run 181 seconds old is presumed dead: it is recovered and the new run starts');
select is((select status::text || ':' || error_code from public.ai_insight_generations where id = 'dddddddd-0000-4000-8000-0000000000d2'), 'failed:run_abandoned',
  'the dead run is marked failed with run_abandoned');
select is((select count(*)::int from public.ai_insight_generations where employee_id = 'bbbbbbbb-0000-4000-8000-000000000016' and status = 'running'), 1,
  'exactly one run is running for that employee afterwards');
-- The stale limit is the caller's: a shorter one recovers a younger run.
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000015', 'bbbbbbbb-0000-4000-8000-000000000001', 0, 30, 30), 'started:-:true:true',
  'the stale limit is the caller''s: with 30 seconds, the 179-second-old run is recovered');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000015', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 10)$q$,
  '22023', null, 'a stale limit under 30 seconds is refused');
-- ===========================================================================
-- Daily cap
-- ===========================================================================
reset role;
-- M2 has 3 runs in the last day (one failed, one succeeded-looking old enough not to matter) and 1 older than 24 hours.
insert into public.ai_insight_generations (employee_id, requested_by, status, error_code, created_at) values
  ('bbbbbbbb-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000002', 'failed', 'http_5xx', now() - interval '2 hours'),
  ('bbbbbbbb-0000-4000-8000-000000000012', 'bbbbbbbb-0000-4000-8000-000000000002', 'failed', 'invalid_content', now() - interval '3 hours'),
  ('bbbbbbbb-0000-4000-8000-000000000013', 'bbbbbbbb-0000-4000-8000-000000000002', 'failed', 'model_refusal', now() - interval '23 hours'),
  ('bbbbbbbb-0000-4000-8000-000000000014', 'bbbbbbbb-0000-4000-8000-000000000002', 'failed', 'http_5xx', now() - interval '25 hours');
set local role service_role;
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000002', 60, 3), 'daily_cap:-:false:false',
  'with a cap of 3 the manager is stopped after 3 runs in 24 hours, failed ones counted');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000002', 60, 4), 'started:-:true:false',
  'with a cap of 4 one more is allowed: the run 25 hours ago does not count');
select is((select count(*)::int from public.ai_insight_generations where requested_by = 'bbbbbbbb-0000-4000-8000-000000000002' and created_at > now() - interval '24 hours'), 4,
  'the allowed run was recorded');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000002', 0, 4), 'in_progress:-:false:false',
  'the next request is "in progress" (the run just started)');
select is(pg_temp.start_run('bbbbbbbb-0000-4000-8000-000000000012', 'bbbbbbbb-0000-4000-8000-000000000001', 0, 1000), 'started:-:true:false',
  'the cap is per manager: M, who has also run before, is not limited by M2');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 0, 180)$q$,
  '22023', null, 'a cap of 0 is refused');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 1001, 180)$q$,
  '22023', null, 'a cap above 1000 is refused');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', -1, 30, 180)$q$,
  '22023', null, 'a negative cooldown is refused');
select throws_ok($q$select * from public.start_ai_generation(null, 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  '22023', null, 'a missing employee is refused');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  'AI004', null, 'a manager can not be the target');
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000003', 60, 30, 180)$q$,
  'AI004', null, 'an employee can not request a run');
-- A user session can not use it, and the service role must not carry a user id.
reset role;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  '42501', null, 'a signed-in manager can not call start_ai_generation');
reset role;
-- ===========================================================================
-- provider_requests
-- ===========================================================================
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select lives_ok($q$update public.ai_insight_generations set provider_requests = 2 where employee_id = 'bbbbbbbb-0000-4000-8000-000000000016' and status = 'running'$q$,
  'the service role can record provider_requests while the run is running');
select throws_ok($q$update public.ai_insight_generations set provider_requests = 25 where employee_id = 'bbbbbbbb-0000-4000-8000-000000000016' and status = 'running'$q$,
  '23514', null, 'but only 0 to 20');
select lives_ok($q$update public.ai_insight_generations set status = 'failed', error_code = 'http_5xx' where employee_id = 'bbbbbbbb-0000-4000-8000-000000000016' and status = 'running'$q$,
  'the run finishes');
select throws_ok($q$update public.ai_insight_generations set provider_requests = 3 where employee_id = 'bbbbbbbb-0000-4000-8000-000000000016' and error_code = 'http_5xx'$q$,
  'AI010', null, 'a finished run can not change provider_requests');
reset role;
-- ===========================================================================
-- get_ai_generation_status: managers only, numbers only
-- ===========================================================================
-- E3 (employee 11): 2 runs by M. Give the failed one some usage.
update public.ai_insight_generations set input_tokens = 1000, output_tokens = 300, latency_ms = 4200, provider_requests = 2
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000012' and requested_by = 'bbbbbbbb-0000-4000-8000-000000000001' and status = 'failed' and error_code = 'http_5xx'
  and created_at < now() - interval '1 minute' and requested_by = 'bbbbbbbb-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000011')), 1,
  'a manager gets one status row');
select is(
  (select array_agg(p.proargnames[i] order by i)
   from pg_proc as p, generate_subscripts(p.proargnames, 1) as i
   where p.oid = 'public.get_ai_generation_status(uuid)'::regprocedure and p.proargmodes[i] = 't'),
  array['server_now', 'last_started_at', 'last_status', 'last_error_code', 'last_input_tokens', 'last_output_tokens', 'last_latency_ms',
        'last_provider_requests', 'running_since', 'attempts_24h', 'input_tokens_24h', 'output_tokens_24h', 'provider_requests_24h', 'failed_24h'],
  'it returns counts, tokens, timings and codes only: no content, prompt or review text column');
select cmp_ok((select attempts_24h from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000011')), '>=', 4,
  'it counts this manager''s runs in 24 hours');
select is((select last_status::text from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000016')), 'failed',
  'it reports the newest run''s status');
select is((select running_since is not null from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000015')), true,
  'it reports a running run');
select is((select count(*)::int from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000003')), 1,
  'and a row exists even for an employee with no runs of their own');
reset role;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000011')), 0,
  'an employee gets nothing from get_ai_generation_status');
select is(public.get_ai_insight_currency('eeeeeeee-0000-4000-8000-000000000001'), null,
  'an employee gets null from get_ai_insight_currency');
reset role;
set local request.jwt.claims = '{}';
set local role anon;
select throws_ok($q$select * from public.get_ai_generation_status('bbbbbbbb-0000-4000-8000-000000000011')$q$, '42501', null,
  'anon can not call get_ai_generation_status');
reset role;
-- ===========================================================================
-- get_ai_insight_currency
-- ===========================================================================
insert into public.ai_insight_generations (id, employee_id, requested_by, status, model, generated_content, created_at) values
  ('dddddddd-0000-4000-8000-0000000000c1', 'bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'm',
   '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}', now() - interval '2 days');
insert into public.ai_insights (id, employee_id, generation_id, status, content, source_review_hash, source_review_count, source_first_month, source_last_month, created_by)
values ('eeeeeeee-0000-4000-8000-0000000000c1', 'bbbbbbbb-0000-4000-8000-000000000003', 'dddddddd-0000-4000-8000-0000000000c1', 'draft',
  '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'),
  2, '2026-01-01', '2026-02-01', 'bbbbbbbb-0000-4000-8000-000000000001');
select set_config('test.hash_c1', source_review_hash, true) from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-0000000000c1';
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000003', current_setting('test.hash_c1')), 'eeeeeeee-0000-4000-8000-0000000000c1'::uuid,
  'a manager finds the draft for these exact reviews (the cache)');
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000003', 'v1:' || repeat('0', 64)), null,
  'a different hash finds nothing');
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000011', current_setting('test.hash_c1')), null,
  'another employee''s reviews never match');
select is(public.get_ai_insight_currency('eeeeeeee-0000-4000-8000-0000000000c1'), true, 'a manager: an insight that matches the current reviews is current');
reset role;
-- A review changes behind the staleness trigger's back: the stale mark is not set, but the hash no longer matches.
set session_replication_role = replica;
update public.performance_reviews set feedback = 'changed quietly' where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003' and review_month = '2026-01-01';
set session_replication_role = origin;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is(public.get_ai_insight_currency('eeeeeeee-0000-4000-8000-0000000000c1'), false,
  'a changed source hash makes it not current, even with no stale mark');
select is(public.get_ai_insight_currency('eeeeeeee-0000-4000-8000-0000000000ff'), null, 'an unknown insight gives null');
reset role;
-- The cache never returns a stale or a rejected insight, and never answers an employee.
update public.ai_insights set stale_at = now() where id = 'eeeeeeee-0000-4000-8000-0000000000c1';
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000003', current_setting('test.hash_c1')), null,
  'a stale insight is not reused');
reset role;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select lives_ok($q$update public.ai_insights set status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-0000000000c1'$q$, 'the manager rejects it');
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000003', current_setting('test.hash_c1')), null,
  'a rejected insight is not reused (it was also stale: both rules agree)');
reset role;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is(public.find_reusable_ai_insight('bbbbbbbb-0000-4000-8000-000000000003', current_setting('test.hash_c1')), null,
  'an employee gets null from find_reusable_ai_insight');
reset role;
select * from finish();
rollback;

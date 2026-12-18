-- AI insights, part 4: create_ai_insight_draft.
-- Run with: npx supabase test db   (local stack only)
--
-- The one way a draft comes into being. It is called with the service role and
-- must re-check the run, the roles, the review count and the source hash
-- itself, save everything or nothing, and handle the previous draft safely.
--
-- Synthetic fixtures (rolled back at the end):
--   M manager (login)   M2 manager (requester demoted in one test)
--   A employee (login)  3 reviews         B1  1 review      N  no reviews
--   H  exactly 2 reviews                  Q   hash changes before the call
--   P  promoted to manager before the call  X  requester demoted before the call
--   R  has a draft, then gets invalid content   W  has an approved insight and a draft
--   Y  has a failed run
-- Error codes: AI001 insufficient_history, AI002 source_changed,
-- AI003 generation_not_running, AI004 invalid_target, AI005 forbidden_context.

create extension if not exists pgtap with schema extensions;

begin;
select plan(43);

-- ---- fixtures (run as postgres) ---------------------------------------------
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
select ('bbbbbbbb-0000-4000-8000-0000000000' || n)::uuid, 'pgtap.x' || n || '@example.com', 'PgTap X' || n,
       'Engineering', 'Engineer', '2025-01-01', 'employee'
from unnest(array['04', '05', '06', '07', '08', '09', '0a', '0b', '0c']) as n;

-- A: 3 reviews. B1 (04): 1. H (05): 2. N (06): 0. P (07), Q (08), R (09), W (0a), Y (0b), X (0c): 2 each.
insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select e.id, m.review_month, 3, 3, 3, 'review ' || to_char(m.review_month, 'YYYY-MM'),
       'bbbbbbbb-0000-4000-8000-000000000001'
from (values
  ('bbbbbbbb-0000-4000-8000-000000000003'::uuid, 3), ('bbbbbbbb-0000-4000-8000-000000000004'::uuid, 1),
  ('bbbbbbbb-0000-4000-8000-000000000005'::uuid, 2), ('bbbbbbbb-0000-4000-8000-000000000007'::uuid, 2),
  ('bbbbbbbb-0000-4000-8000-000000000008'::uuid, 2), ('bbbbbbbb-0000-4000-8000-000000000009'::uuid, 2),
  ('bbbbbbbb-0000-4000-8000-00000000000a'::uuid, 2), ('bbbbbbbb-0000-4000-8000-00000000000b'::uuid, 2),
  ('bbbbbbbb-0000-4000-8000-00000000000c'::uuid, 2)
) as e (id, months)
cross join lateral (
  select (date '2026-01-01' + ((g - 1) || ' month')::interval)::date as review_month
  from generate_series(1, e.months) as g
) as m;

create function pg_temp.std_content() returns jsonb language sql as $$
  select '{
    "summary": "Sum",
    "strengths": [
      {"title": "S1", "detail": "d1", "evidence": [{"month": "2026-01", "field": "feedback", "quote": "q1"}]},
      {"title": "S2", "detail": "d2", "evidence": [{"month": "2026-02", "field": "teamwork", "quote": null}]}
    ],
    "improvementAreas": [
      {"title": "I1", "detail": "d", "evidence": [{"month": "2026-01", "field": "attendance", "quote": null}]}
    ],
    "nextMonthGoals": [
      {"goal": "G1", "rationale": "r", "successMeasure": "m", "evidence": [{"month": "2026-02", "field": "feedback", "quote": "q2"}]}
    ]
  }'::jsonb
$$;

-- The call the Edge Function makes (the service role passes its own arguments).
create function pg_temp.draft_for(p_generation uuid, p_hash text, p_content jsonb default null)
returns uuid language sql as $$
  select public.create_ai_insight_draft(
    p_generation, coalesce(p_content, pg_temp.std_content()), p_hash,
    'test-model-not-real', 'prompt-v1', 'schema-v1', 1234, 567, 2500)
$$;

-- Running runs, one per scenario. Each is requested by M unless noted.
insert into public.ai_insight_generations (id, employee_id, requested_by) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a2', 'bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a3', 'bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a4', 'bbbbbbbb-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a5', 'bbbbbbbb-0000-4000-8000-000000000008', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a6', 'bbbbbbbb-0000-4000-8000-000000000009', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a7', 'bbbbbbbb-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000a8', 'bbbbbbbb-0000-4000-8000-00000000000c', 'bbbbbbbb-0000-4000-8000-000000000002');
-- N (06) has no reviews. Its run is created last, below.
insert into public.ai_insight_generations (id, employee_id, requested_by) values
  ('dddddddd-0000-4000-8000-0000000000a9', 'bbbbbbbb-0000-4000-8000-000000000006', 'bbbbbbbb-0000-4000-8000-000000000001');
-- Y has a run that already failed.
insert into public.ai_insight_generations (id, employee_id, requested_by, status, error_code) values
  ('dddddddd-0000-4000-8000-0000000000aa', 'bbbbbbbb-0000-4000-8000-00000000000b', 'bbbbbbbb-0000-4000-8000-000000000001', 'failed', 'upstream_unavailable');

-- R has a draft (with a finished run behind it). W has an approved insight and a draft.
insert into public.ai_insight_generations (id, employee_id, requested_by, status, model, generated_content) values
  ('dddddddd-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000009', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real', pg_temp.std_content()),
  ('dddddddd-0000-4000-8000-0000000000b2', 'bbbbbbbb-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real', pg_temp.std_content()),
  ('dddddddd-0000-4000-8000-0000000000b3', 'bbbbbbbb-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real', pg_temp.std_content());
insert into public.ai_insights
  (id, employee_id, generation_id, status, content, source_review_hash, source_review_count,
   source_first_month, source_last_month, created_by, approved_by, approved_at)
values
  ('eeeeeeee-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000009', 'dddddddd-0000-4000-8000-0000000000b1', 'draft',
   pg_temp.std_content(), private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000009'), 2, '2026-01-01', '2026-02-01',
   'bbbbbbbb-0000-4000-8000-000000000001', null, null),
  ('eeeeeeee-0000-4000-8000-0000000000b2', 'bbbbbbbb-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-0000000000b2', 'approved',
   pg_temp.std_content(), private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000a'), 2, '2026-01-01', '2026-02-01',
   'bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', now()),
  ('eeeeeeee-0000-4000-8000-0000000000b3', 'bbbbbbbb-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-0000000000b3', 'draft',
   pg_temp.std_content(), private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000a'), 2, '2026-01-01', '2026-02-01',
   'bbbbbbbb-0000-4000-8000-000000000001', null, null);

-- Hashes captured now, before any review changes below.
do $$ begin
  perform set_config('test.hash_a', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000003'), true);
  perform set_config('test.hash_b1', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000004'), true);
  perform set_config('test.hash_h', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000005'), true);
  perform set_config('test.hash_p', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000007'), true);
  perform set_config('test.hash_q', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000008'), true);
  perform set_config('test.hash_r', private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000009'), true);
  perform set_config('test.hash_w', private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000a'), true);
  perform set_config('test.hash_x', private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000c'), true);
end $$;

-- Q's reviews change AFTER the Edge Function read them, before it saves.
update public.performance_reviews set feedback = 'changed while the model was running'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000008' and review_month = '2026-01-01';
-- P is promoted to manager and M2 (X's requester) is demoted, after their runs started.
update public.employees set role = 'manager' where id = 'bbbbbbbb-0000-4000-8000-000000000007';
update public.employees set role = 'employee' where id = 'bbbbbbbb-0000-4000-8000-000000000002';

-- ===========================================================================
-- Refused calls leave nothing behind. All as the service role.
-- ===========================================================================
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;

select throws_ok(
  $q$select public.create_ai_insight_draft('dddddddd-0000-4000-8000-0000000000a1', null, 'v1:x', 'm', 'p', 's', 1, 1, 1)$q$,
  '22023', null, 'a missing content argument is rejected');
select throws_ok(
  $q$select public.create_ai_insight_draft('dddddddd-0000-4000-8000-0000000000a1', '{}', null, 'm', 'p', 's', 1, 1, 1)$q$,
  '22023', null, 'a missing source hash argument is rejected');
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000ff', current_setting('test.hash_a'))$q$,
  'AI003', null, 'an unknown run is rejected');
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000aa', current_setting('test.hash_a'))$q$,
  'AI003', null, 'a run that already failed is rejected');

select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a2', current_setting('test.hash_b1'))$q$,
  'AI001', null, 'one review is not enough history');
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a9', 'v1:' || repeat('0', 64))$q$,
  'AI001', null, 'an employee with no reviews is not enough history');

select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a3', 'v1:' || repeat('0', 64))$q$,
  'AI002', null, 'a hash that is not the current hash is rejected');
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a5', current_setting('test.hash_q'))$q$,
  'AI002', null, 'reviews that changed after the prompt was built are rejected (source_changed)');

select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a4', current_setting('test.hash_p'))$q$,
  'AI004', null, 'a target who became a manager is rejected');
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a8', current_setting('test.hash_x'))$q$,
  'AI004', null, 'a requester who is no longer a manager is rejected');

-- Invalid content: the whole call rolls back, including the earlier steps.
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a6', current_setting('test.hash_r'),
       '{"summary":"s","strengths":[],"improvementAreas":[]}')$q$,
  '23514', null, 'content that fails the shape check is rejected');

-- A user session can never reach it, even holding the right grant.
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"service_role"}';
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a1', current_setting('test.hash_a'))$q$,
  'AI005', null, 'a call that carries a user identity is refused');
set local request.jwt.claims = '{"role":"service_role"}';

reset role;
select is(
  (select string_agg(g.status::text, ',' order by g.id) from public.ai_insight_generations as g
   where g.id in ('dddddddd-0000-4000-8000-0000000000a1', 'dddddddd-0000-4000-8000-0000000000a2',
                  'dddddddd-0000-4000-8000-0000000000a3', 'dddddddd-0000-4000-8000-0000000000a4',
                  'dddddddd-0000-4000-8000-0000000000a5', 'dddddddd-0000-4000-8000-0000000000a6',
                  'dddddddd-0000-4000-8000-0000000000a8', 'dddddddd-0000-4000-8000-0000000000a9')),
  'running,running,running,running,running,running,running,running',
  'every refused call left its run running, so it can be marked failed or retried');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id in ('bbbbbbbb-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000004',
                         'bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000006',
                         'bbbbbbbb-0000-4000-8000-000000000007', 'bbbbbbbb-0000-4000-8000-000000000008',
                         'bbbbbbbb-0000-4000-8000-00000000000c')),
  0, 'no refused call saved an insight');
select is(
  (select string_agg(i.status::text, ',') from public.ai_insights as i
   where i.employee_id = 'bbbbbbbb-0000-4000-8000-000000000009'),
  'draft', 'the invalid-content call changed nothing: R''s earlier draft is still the only insight, still a draft');
select is(
  (select g.generated_content is null from public.ai_insight_generations as g
   where g.id = 'dddddddd-0000-4000-8000-0000000000a6'),
  true, 'the invalid-content call did not record any generated content on its run');

-- ===========================================================================
-- A good call (A: three reviews).
-- ===========================================================================
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select lives_ok(
  $q$select set_config('test.insight_a',
       pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a1', current_setting('test.hash_a'))::text, true)$q$,
  'the service role can create a draft with a current hash');
reset role;

select is(
  (select i.status::text || ' ' || i.employee_id::text || ' ' || i.created_by::text
   from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  'draft bbbbbbbb-0000-4000-8000-000000000003 bbbbbbbb-0000-4000-8000-000000000001',
  'the insight is a draft for the run''s employee, created by the run''s requester');
select is(
  (select i.generation_id::text from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  'dddddddd-0000-4000-8000-0000000000a1', 'the insight points at its run');
select is(
  (select i.source_review_hash from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  current_setting('test.hash_a'), 'the saved source hash is the current hash');
select is(
  (select i.source_review_count::text || ' ' || i.source_first_month::text || ' ' || i.source_last_month::text
   from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  '3 2026-01-01 2026-03-01', 'the review count and months are worked out from the reviews, not passed in');
select is(
  (select i.stale_at is null from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  true, 'a new draft starts fresh');
select is(
  (select i.content from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  pg_temp.std_content(), 'the draft''s content is the model output');
select is(
  (select g.status::text || ' ' || g.model || ' ' || g.prompt_version || ' ' || g.schema_version || ' '
          || g.input_tokens || ' ' || g.output_tokens || ' ' || g.latency_ms
   from public.ai_insight_generations as g where g.id = 'dddddddd-0000-4000-8000-0000000000a1'),
  'succeeded test-model-not-real prompt-v1 schema-v1 1234 567 2500',
  'the run is marked succeeded with model, versions and usage');
select is(
  (select g.generated_content from public.ai_insight_generations as g where g.id = 'dddddddd-0000-4000-8000-0000000000a1'),
  pg_temp.std_content(), 'the run keeps the original generated content');

set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a1', current_setting('test.hash_a'))$q$,
  'AI003', null, 'the same run can not create a second draft');

-- Exactly two reviews is enough.
select lives_ok(
  $q$select set_config('test.insight_h',
       pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a3', current_setting('test.hash_h'))::text, true)$q$,
  'exactly two reviews is enough, and the earlier refused attempt on this run did not use it up');
reset role;
select is(
  (select i.source_review_count::text || ' ' || i.source_first_month::text || ' ' || i.source_last_month::text
   from public.ai_insights as i where i.id = current_setting('test.insight_h')::uuid),
  '2 2026-01-01 2026-02-01', 'the two-review draft records two reviews');

-- ===========================================================================
-- The previous draft is superseded safely; an approved insight is untouched.
-- ===========================================================================
-- W has a draft and an approved insight, and a running run (a7).
set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;
select lives_ok(
  $q$select set_config('test.insight_w',
       pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a7', current_setting('test.hash_w'))::text, true)$q$,
  'a new draft can be created while an older draft and an approved insight exist');
reset role;
select is(
  (select i.status::text from public.ai_insights as i where i.id = 'eeeeeeee-0000-4000-8000-0000000000b3'),
  'superseded', 'the previous draft was superseded');
select is(
  (select i.status::text from public.ai_insights as i where i.id = 'eeeeeeee-0000-4000-8000-0000000000b2'),
  'approved', 'the approved insight is untouched until a manager approves the new draft');
select is(
  (select i.status::text from public.ai_insights as i where i.id = current_setting('test.insight_w')::uuid),
  'draft', 'the new insight is the draft');
select is(
  (select count(*)::int from public.ai_insights where employee_id = 'bbbbbbbb-0000-4000-8000-00000000000a' and status = 'draft'),
  1, 'the employee has exactly one draft');
select is(
  (select i.content from public.ai_insights as i where i.id = 'eeeeeeee-0000-4000-8000-0000000000b3'),
  pg_temp.std_content(), 'the superseded draft''s content is unchanged');

-- ===========================================================================
-- Who can call it.
-- ===========================================================================
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok(
  $q$select public.create_ai_insight_draft('dddddddd-0000-4000-8000-0000000000a7',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       private.review_source_hash('bbbbbbbb-0000-4000-8000-00000000000a'), 'm', 'p', 's', 1, 1, 1)$q$,
  '42501', null, 'a signed-in manager can not call create_ai_insight_draft, even with a valid run and hash');
set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select throws_ok(
  $q$select public.create_ai_insight_draft('dddddddd-0000-4000-8000-0000000000a7',
       '{"summary":"s","strengths":[],"improvementAreas":[],"nextMonthGoals":[]}',
       'v1:' || repeat('0', 64), 'm', 'p', 's', 1, 1, 1)$q$,
  '42501', null, 'anon can not call create_ai_insight_draft');
reset role;

-- A user context is refused even for the database owner, whose EXECUTE is automatic.
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $q$select pg_temp.draft_for('dddddddd-0000-4000-8000-0000000000a7', current_setting('test.hash_w'))$q$,
  'AI005', null, 'the function refuses any call made in a signed-in user''s context');
set local request.jwt.claims = '{}';

-- ===========================================================================
-- A created draft works with the rest of the system.
-- ===========================================================================
-- A manager approves A's new draft.
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select lives_ok(
  format($q$update public.ai_insights set status = 'approved' where id = %L$q$, current_setting('test.insight_a')),
  'a manager can approve a draft that create_ai_insight_draft made');
select is(
  (select i.status::text from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  'approved', 'the draft is approved');

-- The employee sees it.
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.ai_insights), 1,
  'the employee sees their approved insight');
select is((select i.content ->> 'summary' from public.ai_insights as i), 'Sum',
  'the employee reads the approved text');

-- A review changes: the insight stops being visible to the employee.
reset role;
set local request.jwt.claims = '{}';
update public.performance_reviews set feedback = 'a later correction'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000003' and review_month = '2026-03-01';
select is(
  (select i.stale_at is not null from public.ai_insights as i where i.id = current_setting('test.insight_a')::uuid),
  true, 'the review change marked the created insight stale');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from public.ai_insights), 0,
  'the employee no longer sees the insight once a source review changed');

reset role;
select * from finish();
rollback;

-- AI insights, part 3: the transition guards.
-- Run with: npx supabase test db   (local stack only)
--
-- What may change, who may change it, and when. Authorized paths and
-- unauthorized paths are both covered: a manager editing and approving, and
-- every way of trying to do more than that (other statuses, other columns,
-- stale or changed reviews, the owner, the service role).
--
-- Synthetic fixtures (rolled back at the end):
--   M, M2  managers with logins     E1..E9  employees (no login needed here)
-- Error codes: 42501 not allowed, AI002 source_changed, AI006 insight_stale,
-- AI007 invalid_transition, AI008 not_editable, AI009 evidence_changed,
-- AI010 immutable_column, AI004 invalid_target.

create extension if not exists pgtap with schema extensions;

begin;
select plan(81);

-- ---- fixtures (run as postgres) ---------------------------------------------
insert into public.review_settings (period_start, reference_month)
values ('2026-01-01', '2026-12-01')
on conflict (id) do update
  set period_start = excluded.period_start, reference_month = excluded.reference_month;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.manager2@example.com', '{}', '{}'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pgtap.employee@example.com', '{}', '{}');

insert into public.employees (id, auth_user_id, email, name, department, job_title, start_month, role) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'pgtap.manager@example.com', 'PgTap Manager', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002', 'pgtap.manager2@example.com', 'PgTap Manager Two', 'Operations', 'Head', '2024-01-01', 'manager'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-000000000003', 'pgtap.employee@example.com', 'PgTap Employee', 'Operations', 'Analyst', '2025-01-01', 'employee');

insert into public.employees (id, email, name, department, job_title, start_month, role)
select ('bbbbbbbb-0000-4000-8000-0000000000' || n)::uuid, 'pgtap.e' || n || '@example.com', 'PgTap E' || n,
       'Engineering', 'Engineer', '2025-01-01', 'employee'
from unnest(array['21', '22', '23', '24', '25', '26', '27', '28', '29']) as n;

-- Two reviews (2026-01, 2026-02) for every one of E1..E9, written by M.
insert into public.performance_reviews
  (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
select e.id, m.review_month, 3, 3, 3, 'review ' || to_char(m.review_month, 'YYYY-MM'),
       'bbbbbbbb-0000-4000-8000-000000000001'
from public.employees as e
cross join (values (date '2026-01-01'), (date '2026-02-01')) as m (review_month)
where e.email like 'pgtap.e%@example.com';

-- The model output every fixture insight starts from: two strengths, one
-- improvement area and one goal, each with its own evidence.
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


-- created_by and approved_by are not readable through the API roles (see the
-- hide_actors migration and 09). To check what was STORED, read them as the
-- fixture owner: a SECURITY DEFINER function in pg_temp runs as postgres.
create function pg_temp.stored_actor(p_id uuid)
returns table (approved_by uuid, approved_at timestamptz)
language sql
security definer
as $$ select i.approved_by, i.approved_at from public.ai_insights as i where i.id = p_id $$;

-- One succeeded run plus one insight with the employee's REAL current hash.
create function pg_temp.mk_insight(p_insight uuid, p_gen uuid, p_employee uuid, p_status text, p_stale boolean default false)
returns void language plpgsql as $$
begin
  insert into public.ai_insight_generations (id, employee_id, requested_by, status, model, generated_content)
  values (p_gen, p_employee, 'bbbbbbbb-0000-4000-8000-000000000001', 'succeeded', 'test-model-not-real', pg_temp.std_content());
  insert into public.ai_insights
    (id, employee_id, generation_id, status, content, source_review_hash, source_review_count,
     source_first_month, source_last_month, created_by, approved_by, approved_at, stale_at)
  values (p_insight, p_employee, p_gen, p_status::public.insight_status, pg_temp.std_content(),
          private.review_source_hash(p_employee), 2, '2026-01-01', '2026-02-01',
          'bbbbbbbb-0000-4000-8000-000000000001',
          case when p_status = 'approved' then 'bbbbbbbb-0000-4000-8000-000000000002'::uuid end,
          case when p_status = 'approved' then timestamptz '2026-03-01 00:00:00+00' end,
          case when p_stale then timestamptz '2026-03-02 00:00:00+00' end);
end;
$$;

-- E1 edit tests. E2 approve + supersede. E3 approve with an edit. E4 reject.
-- E5 stale. E6 hash mismatch. E7 final statuses. E8 owner supersede. E9 stale_at rules.
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000011', 'dddddddd-0000-4000-8000-000000000011', 'bbbbbbbb-0000-4000-8000-000000000021', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000021', 'dddddddd-0000-4000-8000-000000000021', 'bbbbbbbb-0000-4000-8000-000000000022', 'approved');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000022', 'dddddddd-0000-4000-8000-000000000022', 'bbbbbbbb-0000-4000-8000-000000000022', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000031', 'dddddddd-0000-4000-8000-000000000031', 'bbbbbbbb-0000-4000-8000-000000000023', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000041', 'dddddddd-0000-4000-8000-000000000041', 'bbbbbbbb-0000-4000-8000-000000000024', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000051', 'dddddddd-0000-4000-8000-000000000051', 'bbbbbbbb-0000-4000-8000-000000000025', 'approved');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000052', 'dddddddd-0000-4000-8000-000000000052', 'bbbbbbbb-0000-4000-8000-000000000025', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000061', 'dddddddd-0000-4000-8000-000000000061', 'bbbbbbbb-0000-4000-8000-000000000026', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000071', 'dddddddd-0000-4000-8000-000000000071', 'bbbbbbbb-0000-4000-8000-000000000027', 'approved');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000072', 'dddddddd-0000-4000-8000-000000000072', 'bbbbbbbb-0000-4000-8000-000000000027', 'rejected');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000073', 'dddddddd-0000-4000-8000-000000000073', 'bbbbbbbb-0000-4000-8000-000000000027', 'superseded');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000081', 'dddddddd-0000-4000-8000-000000000081', 'bbbbbbbb-0000-4000-8000-000000000028', 'draft');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000082', 'dddddddd-0000-4000-8000-000000000082', 'bbbbbbbb-0000-4000-8000-000000000028', 'approved');
select pg_temp.mk_insight('eeeeeeee-0000-4000-8000-000000000091', 'dddddddd-0000-4000-8000-000000000091', 'bbbbbbbb-0000-4000-8000-000000000029', 'draft');

-- ===========================================================================
-- Editing a draft (manager M). Evidence is preserved, text is free.
-- ===========================================================================
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;

select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_set(jsonb_set(content, '{strengths,0,evidence}', content #> '{strengths,1,evidence}'),
                             '{strengths,1,evidence}', content #> '{strengths,0,evidence}')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'swapping evidence between two items is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_insert(content, '{strengths,2}', content #> '{strengths,0}')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'duplicating an item (and its evidence) is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_set(content, '{strengths,0,evidence,0,quote}', '"invented quote"')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'changing a quote is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_set(content, '{strengths,0,evidence,0,month}', '"2026-02"')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'pointing evidence at another month is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_insert(content, '{strengths,0,evidence,1}', '{"month":"2026-01","field":"teamwork","quote":null}')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'adding evidence to an item is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = content #- '{improvementAreas,0,evidence,0}'
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'removing an item''s evidence is rejected');
select throws_ok(
  $q$update public.ai_insights
     set content = jsonb_insert(content, '{nextMonthGoals,1}',
       '{"goal":"new","rationale":"r","successMeasure":"m","evidence":[{"month":"2026-01","field":"feedback","quote":"fresh"}]}')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'AI009', null, 'adding a new item with new evidence is rejected');

select lives_ok(
  $q$update public.ai_insights
     set content = jsonb_set(content, '{strengths,0,detail}', '"edited text"')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'a manager can rewrite an item''s text on a draft');
select lives_ok(
  $q$update public.ai_insights
     set content = jsonb_set(content, '{summary}', '"New summary"') #- '{strengths,1}'
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'a manager can edit the summary and remove an item on a draft');
select is(
  (select content #>> '{strengths,0,detail}' from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000011'),
  'edited text', 'the edit is saved');
select is(
  (select jsonb_array_length(content -> 'strengths') from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000011'),
  1, 'the removed item is gone');
select is(
  (select content #> '{strengths,0,evidence}' from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000011'),
  '[{"month": "2026-01", "field": "feedback", "quote": "q1"}]'::jsonb,
  'the kept item still carries its original evidence (month, field and quote)');
select is(
  (select generated_content #>> '{strengths,0,detail}' from public.ai_insight_generations
   where id = 'dddddddd-0000-4000-8000-000000000011'),
  'd1', 'the original generated content is unchanged by the manager''s edits');

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $q$update public.ai_insights
     set content = jsonb_set(content, '{strengths,0,detail}', '"second manager edit"')
     where id = 'eeeeeeee-0000-4000-8000-000000000011'$q$,
  'any manager can edit any employee''s draft');

-- ===========================================================================
-- Content can be edited only while the insight is a draft.
-- ===========================================================================
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $q$update public.ai_insights set content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI008', null, 'content of an approved insight can not be edited');
select throws_ok(
  $q$update public.ai_insights set content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000072'$q$,
  'AI008', null, 'content of a rejected insight can not be edited');
select throws_ok(
  $q$update public.ai_insights set content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000073'$q$,
  'AI008', null, 'content of a superseded insight can not be edited');

-- ===========================================================================
-- Approving: stamping, and superseding the previous approved insight (E2).
-- ===========================================================================
select lives_ok(
  $q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000022'$q$,
  'a manager can approve a current draft');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000022'), 'approved',
  'the draft is now approved');
select is((select approved_by::text from pg_temp.stored_actor('eeeeeeee-0000-4000-8000-000000000022')),
  'bbbbbbbb-0000-4000-8000-000000000001', 'approved_by is the approving manager, taken from the session');
select ok(
  (select approved_at between clock_timestamp() - interval '1 minute' and clock_timestamp()
   from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000022'),
  'approved_at is stamped by the database at approval time');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000021'), 'superseded',
  'approving supersedes the previously approved insight');
select ok(
  (select approved_by = 'bbbbbbbb-0000-4000-8000-000000000002'
          and approved_at = timestamptz '2026-03-01 00:00:00+00'
   from pg_temp.stored_actor('eeeeeeee-0000-4000-8000-000000000021')),
  'the superseded insight keeps its original approver and time');
select is(
  (select count(*)::int from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000022' and status = 'approved'),
  1, 'exactly one approved insight remains for the employee');

-- A second manager approving, with an edit in the same update (E3).
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $q$update public.ai_insights set status = 'approved', content = jsonb_set(content, '{summary}', '"Approved wording"')
     where id = 'eeeeeeee-0000-4000-8000-000000000031'$q$,
  'a manager can edit and approve in one update');
select is((select approved_by::text from pg_temp.stored_actor('eeeeeeee-0000-4000-8000-000000000031')),
  'bbbbbbbb-0000-4000-8000-000000000002', 'approved_by is the second manager, not the first');
select is((select content ->> 'summary' from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000031'),
  'Approved wording', 'the edit made while approving is saved');
select throws_ok(
  $q$update public.ai_insights set status = 'approved', content = jsonb_set(content, '{strengths,0,evidence,0,quote}', '"x"')
     where id = 'eeeeeeee-0000-4000-8000-000000000041'$q$,
  'AI009', null, 'approving while altering evidence is rejected');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000041'), 'draft',
  'the rejected approval left the draft a draft');

-- ===========================================================================
-- Rejecting (E4), and the moves that are not allowed.
-- ===========================================================================
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $q$update public.ai_insights set status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-000000000041'$q$,
  'a manager can reject a draft');
select is(
  (select i.status::text || ' ' || coalesce(a.approved_by::text, 'none') || ' ' || coalesce(a.approved_at::text, 'none')
   from public.ai_insights as i, pg_temp.stored_actor('eeeeeeee-0000-4000-8000-000000000041') as a
   where i.id = 'eeeeeeee-0000-4000-8000-000000000041'),
  'rejected none none', 'a rejected insight has no approver and no approval time');

select throws_ok($q$update public.ai_insights set status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI007', null, 'approved to rejected is not allowed');
select throws_ok($q$update public.ai_insights set status = 'draft' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI007', null, 'approved back to draft is not allowed');
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000072'$q$,
  'AI007', null, 'rejected to approved is not allowed');
select throws_ok($q$update public.ai_insights set status = 'draft' where id = 'eeeeeeee-0000-4000-8000-000000000072'$q$,
  'AI007', null, 'rejected back to draft is not allowed');
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000073'$q$,
  'AI007', null, 'superseded to approved is not allowed');
select throws_ok($q$update public.ai_insights set status = 'draft' where id = 'eeeeeeee-0000-4000-8000-000000000073'$q$,
  'AI007', null, 'superseded back to draft is not allowed');
select throws_ok($q$update public.ai_insights set status = 'superseded' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  '42501', null, 'a manager can not supersede an approved insight (system only)');
select throws_ok($q$update public.ai_insights set status = 'superseded' where id = 'eeeeeeee-0000-4000-8000-000000000081'$q$,
  '42501', null, 'a manager can not supersede a draft (system only)');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000071'), 'approved',
  'none of the refused moves changed the approved insight');

-- ===========================================================================
-- Approval re-checks the source reviews, inside the same transaction.
-- ===========================================================================
-- E5 has an approved insight and a draft. A review changes (as the database
-- owner): the staleness trigger marks both.
reset role;
set local request.jwt.claims = '{}';
update public.performance_reviews set teamwork = 5
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000025' and review_month = '2026-02-01';

set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000052'$q$,
  'AI006', null, 'a draft marked stale can not be approved');
select is(
  (select string_agg(status::text, ',' order by status::text) from public.ai_insights
   where employee_id = 'bbbbbbbb-0000-4000-8000-000000000025'),
  'approved,draft',
  'the refused approval superseded nothing: the earlier approved insight is still approved');

-- Undo the review change. The hash matches again, but stale_at is never cleared.
reset role;
set local request.jwt.claims = '{}';
update public.performance_reviews set teamwork = 3
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000025' and review_month = '2026-02-01';
select is(private.review_source_hash('bbbbbbbb-0000-4000-8000-000000000025'),
  (select source_review_hash from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000052'),
  'after undoing the change the current hash equals the insight''s hash again');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000052'$q$,
  'AI006', null, 'a stale draft stays unapprovable even when its hash matches again');
select lives_ok($q$update public.ai_insights set status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-000000000052'$q$,
  'a stale draft can still be rejected');

-- E6: the review changes while the staleness trigger is OFF, so stale_at stays
-- null. Only the hash re-check stands between that draft and approval.
reset role;
set local request.jwt.claims = '{}';
alter table public.performance_reviews disable trigger performance_reviews_mark_insights_stale;
update public.performance_reviews set feedback = 'changed behind the trigger''s back'
where employee_id = 'bbbbbbbb-0000-4000-8000-000000000026' and review_month = '2026-01-01';
alter table public.performance_reviews enable trigger performance_reviews_mark_insights_stale;

select is((select stale_at is null from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000061'), true,
  'setup: the E6 insight was not marked stale (the trigger was off)');
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000061'$q$,
  'AI002', null, 'approval re-checks the hash itself: changed reviews block it even with stale_at null');
select is((select status::text from public.ai_insights where id = 'eeeeeeee-0000-4000-8000-000000000061'), 'draft',
  'the refused approval left the draft a draft');

-- ===========================================================================
-- The database owner gets no general bypass.
-- ===========================================================================
reset role;
set local request.jwt.claims = '{}';

select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000081'$q$,
  '42501', null, 'the owner can not approve: approval needs a signed-in manager');
select throws_ok($q$update public.ai_insights set status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-000000000081'$q$,
  '42501', null, 'the owner can not reject either without a signed-in manager');
select throws_ok($q$update public.ai_insights set approved_by = 'bbbbbbbb-0000-4000-8000-000000000001' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not rewrite who approved');
select throws_ok($q$update public.ai_insights set approved_at = now() where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not rewrite when it was approved');
select throws_ok($q$update public.ai_insights set employee_id = 'bbbbbbbb-0000-4000-8000-000000000021' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not move an insight to another employee');
select throws_ok($q$update public.ai_insights set source_review_hash = 'v1:' || repeat('2', 64) where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not change the source hash');
select throws_ok($q$update public.ai_insights set generation_id = 'dddddddd-0000-4000-8000-000000000072' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not repoint an insight at another generation');
select throws_ok($q$update public.ai_insights set created_by = 'bbbbbbbb-0000-4000-8000-000000000002' where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI010', null, 'the owner can not change who created an insight');
select throws_ok($q$update public.ai_insights set content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000071'$q$,
  'AI008', null, 'the owner can not edit an approved insight''s content');
select throws_ok($q$update public.ai_insights set status = 'approved' where id = 'eeeeeeee-0000-4000-8000-000000000072'$q$,
  'AI007', null, 'the owner can not revive a rejected insight');

-- The two narrow system changes.
select lives_ok($q$update public.ai_insights set status = 'superseded' where id = 'eeeeeeee-0000-4000-8000-000000000081'$q$,
  'the owner (system code) can supersede a draft');
select lives_ok($q$update public.ai_insights set status = 'superseded' where id = 'eeeeeeee-0000-4000-8000-000000000082'$q$,
  'the owner (system code) can supersede an approved insight');
select is(
  (select string_agg(status::text, ',' order by id) from public.ai_insights where employee_id = 'bbbbbbbb-0000-4000-8000-000000000028'),
  'superseded,superseded', 'both E8 insights are superseded');
select throws_ok(
  $q$update public.ai_insights set status = 'superseded', content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'AI010', null, 'superseding can not smuggle in a content change');

-- stale_at: null to a timestamp only, and nothing else in the same update.
select throws_ok($q$update public.ai_insights set stale_at = now(), status = 'rejected' where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'AI010', null, 'marking stale can not also change the status');
select throws_ok(
  $q$update public.ai_insights set stale_at = now(), content = jsonb_set(content, '{summary}', '"x"') where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'AI010', null, 'marking stale can not also change the content');
select lives_ok($q$update public.ai_insights set stale_at = timestamptz '2026-04-01 00:00:00+00' where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'stale_at can be set from null on its own');
select throws_ok($q$update public.ai_insights set stale_at = null where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'AI010', null, 'stale_at can never be cleared');
select throws_ok($q$update public.ai_insights set stale_at = timestamptz '2027-01-01 00:00:00+00' where id = 'eeeeeeee-0000-4000-8000-000000000091'$q$,
  'AI010', null, 'stale_at can never be moved once set');

-- ===========================================================================
-- Generation records: finish once, then frozen. Only the owner records output.
-- ===========================================================================
insert into public.ai_insight_generations (id, employee_id, requested_by) values
  ('dddddddd-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-4000-8000-000000000021', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000f2', 'bbbbbbbb-0000-4000-8000-000000000022', 'bbbbbbbb-0000-4000-8000-000000000001'),
  ('dddddddd-0000-4000-8000-0000000000f3', 'bbbbbbbb-0000-4000-8000-000000000023', 'bbbbbbbb-0000-4000-8000-000000000001');

set local request.jwt.claims = '{"role":"service_role"}';
set local role service_role;

select lives_ok(
  $q$update public.ai_insight_generations set status = 'failed', error_code = 'upstream_unavailable', latency_ms = 900
     where id = 'dddddddd-0000-4000-8000-0000000000f1'$q$,
  'service_role can finish a run as failed');
select throws_ok(
  $q$update public.ai_insight_generations set model = 'other' where id = 'dddddddd-0000-4000-8000-0000000000f1'$q$,
  'AI010', null, 'a failed run is frozen');
select throws_ok(
  $q$update public.ai_insight_generations set status = 'running', error_code = null where id = 'dddddddd-0000-4000-8000-0000000000f1'$q$,
  'AI007', null, 'a failed run can not go back to running');
select throws_ok(
  $q$update public.ai_insight_generations set status = 'succeeded' where id = 'dddddddd-0000-4000-8000-0000000000f2'$q$,
  '42501', null, 'service_role can not mark a run succeeded: only create_ai_insight_draft records output');
select throws_ok(
  $q$update public.ai_insight_generations set generated_content = '{}' where id = 'dddddddd-0000-4000-8000-0000000000f2'$q$,
  '42501', null, 'service_role can not write generated_content (no column privilege)');
select throws_ok(
  $q$update public.ai_insight_generations set requested_by = 'bbbbbbbb-0000-4000-8000-000000000002' where id = 'dddddddd-0000-4000-8000-0000000000f2'$q$,
  '42501', null, 'service_role can not change who requested a run (no column privilege)');
select throws_ok(
  $q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000024', 'bbbbbbbb-0000-4000-8000-000000000003', 60, 30, 180)$q$,
  'AI004', null, 'a run must be requested by a manager');
select throws_ok(
  $q$select * from public.start_ai_generation('bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000001', 60, 30, 180)$q$,
  'AI004', null, 'a run can only target an employee, not a manager');

reset role;
set local request.jwt.claims = '{}';
select throws_ok(
  $q$update public.ai_insight_generations set generated_content = '{"summary":"rewritten"}' where id = 'dddddddd-0000-4000-8000-000000000011'$q$,
  'AI010', null, 'even the owner can not rewrite a run''s generated content');
select throws_ok(
  $q$update public.ai_insight_generations set model = 'other' where id = 'dddddddd-0000-4000-8000-000000000011'$q$,
  'AI010', null, 'even the owner can not change a finished run''s model');
select throws_ok(
  $q$update public.ai_insight_generations set status = 'failed', error_code = 'x_y' where id = 'dddddddd-0000-4000-8000-000000000011'$q$,
  'AI007', null, 'a succeeded run can not become failed');
select throws_ok(
  $q$update public.ai_insight_generations set employee_id = 'bbbbbbbb-0000-4000-8000-000000000022' where id = 'dddddddd-0000-4000-8000-0000000000f3'$q$,
  'AI010', null, 'a run can not be moved to another employee');
select lives_ok(
  $q$update public.ai_insight_generations
     set status = 'succeeded', model = 'test-model-not-real', generated_content = '{"summary":"ok"}'
     where id = 'dddddddd-0000-4000-8000-0000000000f3'$q$,
  'the owner (create_ai_insight_draft) can record a run''s output');
select throws_ok(
  $q$update public.ai_insight_generations set generated_content = '{"summary":"again"}' where id = 'dddddddd-0000-4000-8000-0000000000f3'$q$,
  'AI010', null, 'the output can be recorded only once');

select * from finish();
rollback;

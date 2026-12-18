-- AI insights: the source-review hash, the review snapshot, and staleness.
--
-- An insight is built from an employee's latest 12 reviews. The hash below is a
-- fingerprint of exactly those reviews, computed here in SQL and nowhere else,
-- so the Edge Function, the approval guard and the employee policy can never
-- disagree about what "the same reviews" means.
--
-- What goes into the hash: month, the three scores and the feedback text, per
-- review, oldest month first. Review ids, reviewer and timestamps are left out
-- on purpose, so a save that changes nothing does not change the hash. Names
-- and emails are not in it, and are never sent to the model.
--
-- Every function pins search_path to '' and uses qualified names. They live in
-- the unexposed `private` schema, except the snapshot RPC the Edge Function
-- calls with the manager's own session.

-- ---------------------------------------------------------------------------
-- The canonical source: the latest 12 reviews, oldest first, as jsonb.
-- SECURITY INVOKER: it sees what the CALLER may see (RLS applies). Returns null
-- when there are no visible reviews.
-- ---------------------------------------------------------------------------
create function private.review_source_canonical(p_employee_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_agg(
    jsonb_build_object(
      'month', to_char(r.review_month, 'YYYY-MM'),
      'output_quality', r.output_quality,
      'attendance', r.attendance,
      'teamwork', r.teamwork,
      'feedback', r.feedback
    )
    order by r.review_month
  )
  from (
    select pr.review_month, pr.output_quality, pr.attendance, pr.teamwork, pr.feedback
    from public.performance_reviews as pr
    where pr.employee_id = p_employee_id
    order by pr.review_month desc
    limit 12
  ) as r
$$;

-- ---------------------------------------------------------------------------
-- The fingerprint of a canonical source. Pure: same input, same output.
-- jsonb renders with a fixed key order, so the text is stable. Null when empty.
-- ---------------------------------------------------------------------------
create function private.hash_review_source(p_source jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_source is null
      or jsonb_typeof(p_source) <> 'array'
      or jsonb_array_length(p_source) = 0
    then null
    else 'v1:' || encode(sha256(convert_to(p_source::text, 'UTF8')), 'hex')
  end
$$;

-- ---------------------------------------------------------------------------
-- The CURRENT hash of an employee's latest 12 reviews, whatever RLS would show
-- the caller. SECURITY DEFINER, so the answer is the same for everyone who may
-- ask. Who may ask: a manager, the employee themselves, or a trusted caller
-- with no signed-in user (the database owner or, later, the service role;
-- API roles without a signed-in user have no EXECUTE privilege at all).
-- Anyone else gets null, never another person's hash.
-- ---------------------------------------------------------------------------
create function private.review_source_hash(p_employee_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and not (select private.is_manager())
     and p_employee_id is distinct from (select private.current_employee_id()) then
    return null;
  end if;

  -- Called from this SECURITY DEFINER function, the invoker function below runs
  -- as the function owner, so it reads every review rather than the caller's.
  return private.hash_review_source(private.review_source_canonical(p_employee_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- public.get_review_snapshot: the reviews AND their hash from one read.
-- SECURITY INVOKER: it returns only what the caller's RLS allows, so a manager
-- gets the employee's reviews and anyone else gets an empty snapshot. The Edge
-- Function builds its prompt from `reviews` and saves `hash`, so the two can
-- not come from different moments.
--   { "hash": "v1:..." | null, "reviews": [ {month, output_quality, ...}, ... ] }
-- ---------------------------------------------------------------------------
create function public.get_review_snapshot(p_employee_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'hash', private.hash_review_source(s.source),
    'reviews', coalesce(s.source, '[]'::jsonb)
  )
  from (select private.review_source_canonical(p_employee_id) as source) as s
$$;

-- ---------------------------------------------------------------------------
-- Staleness: when a review changes, the employee's open insights are marked.
-- Fail-closed on purpose: any change to a review's scores or feedback, any new
-- review and any removed review marks the insights, without working out
-- whether the change fell inside the latest 12. `stale_at` is never cleared, so
-- a change that is later undone still needs a fresh insight.
-- SECURITY DEFINER because a manager has no UPDATE privilege on ai_insights.
-- Only draft and approved insights are marked: rejected and superseded rows are
-- history and are never shown.
-- ---------------------------------------------------------------------------
create function private.mark_insights_stale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
begin
  -- A save that changes nothing about the content does not make anything stale.
  if tg_op = 'UPDATE'
     and (old.output_quality, old.attendance, old.teamwork, old.feedback)
         is not distinct from (new.output_quality, new.attendance, new.teamwork, new.feedback) then
    return null;
  end if;

  v_employee_id := case when tg_op = 'DELETE' then old.employee_id else new.employee_id end;

  update public.ai_insights as i
  set stale_at = clock_timestamp()
  where i.employee_id = v_employee_id
    and i.status in ('draft', 'approved')
    and i.stale_at is null;

  return null;
end;
$$;

create trigger performance_reviews_mark_insights_stale
  after insert or update or delete on public.performance_reviews
  for each row execute function private.mark_insights_stale();

-- ---------------------------------------------------------------------------
-- Privileges. Nothing is callable by PUBLIC or anon.
--   * The snapshot RPC and the two functions it calls are for signed-in users.
--   * review_source_hash gets its grants with the policies that call it.
--   * The trigger function is never called directly.
-- ---------------------------------------------------------------------------
revoke all on function private.review_source_canonical(uuid) from public, anon;
revoke all on function private.hash_review_source(jsonb) from public, anon;
revoke all on function private.review_source_hash(uuid) from public, anon, authenticated;
revoke all on function private.mark_insights_stale() from public, anon, authenticated;
revoke all on function public.get_review_snapshot(uuid) from public, anon;

grant execute on function private.review_source_canonical(uuid) to authenticated;
grant execute on function private.hash_review_source(jsonb) to authenticated;
grant execute on function public.get_review_snapshot(uuid) to authenticated;

-- AI insights: keep the identities of who created and who approved an insight
-- out of what the Data API can read.
--
-- Until now `authenticated` could SELECT every column of ai_insights. An employee
-- who may read their own approved insight could therefore also read created_by
-- and approved_by: the employees.id of the managers involved. They can not look
-- those ids up (RLS hides other people's employee rows), but an internal
-- identifier of a colleague is still not theirs to see, and nothing in an
-- employee's view needs it.
--
-- Column privileges belong to a ROLE, and managers and employees share
-- `authenticated`, so the columns can not be hidden from employees alone with a
-- grant. Instead nobody reads them through the table API:
--   * SELECT is limited to the other columns (below). Selecting created_by or
--     approved_by, or `select *`, now fails with "permission denied" for both
--     roles. The write guards still see them (a trigger reads OLD and NEW rows
--     whatever the column privileges), and so do the SECURITY DEFINER functions.
--   * Managers, who do have a reason to see who approved something, get the
--     NAMES through get_ai_insight_provenance, which refuses everyone else.
-- Row visibility (the policies from the RLS migration) is unchanged, and the
-- policies only read columns that are still granted.

revoke select on table public.ai_insights from authenticated;

grant select (
  id,
  employee_id,
  generation_id,
  status,
  content,
  source_review_hash,
  source_review_count,
  source_first_month,
  source_last_month,
  stale_at,
  approved_at,
  created_at,
  updated_at
) on table public.ai_insights to authenticated;

-- ---------------------------------------------------------------------------
-- Who made and who approved one insight, as names, for managers only.
-- SECURITY DEFINER so it can read the hidden columns; it returns nothing unless
-- the caller is a manager (read from employees, never from the token), and it
-- returns names, not ids. A manager already sees every employee, so this shows
-- them nothing new.
-- ---------------------------------------------------------------------------
create function public.get_ai_insight_provenance(p_insight_id uuid)
returns table (created_by_name text, approved_by_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_manager()) then
    return;
  end if;

  return query
  select creator.name, approver.name
  from public.ai_insights as i
  join public.employees as creator on creator.id = i.created_by
  left join public.employees as approver on approver.id = i.approved_by
  where i.id = p_insight_id;
end;
$$;

revoke all on function public.get_ai_insight_provenance(uuid) from public, anon;
grant execute on function public.get_ai_insight_provenance(uuid) to authenticated;

-- Row Level Security policies and the grants behind them.
--
-- Access model (one manager role, many employees):
--   * A manager reads every employee and every review, and writes reviews.
--   * An employee reads only their own employee row and their own reviews.
--   * Nobody can change employees through the Data API (no roles, no profile edits).
--   * Nobody can delete reviews, and nobody can write review_settings.
--   * `anon` gets nothing. A signed-in user with no employees row sees no
--     people and no reviews.
--
-- Two independent layers: table/column GRANTs decide what a role may attempt at
-- all, and RLS policies decide which rows. Roles are always read from
-- public.employees.role through the private helpers, never from the token.
--
-- Policies call the helpers as `(select private.fn())` so Postgres evaluates
-- them once per statement instead of once per row.

-- ---------------------------------------------------------------------------
-- Grants. Start from zero (the core_schema migration already revoked these;
-- repeating it keeps this file correct on its own), then grant the minimum.
-- ---------------------------------------------------------------------------
revoke all on table public.employees from anon, authenticated;
revoke all on table public.review_settings from anon, authenticated;
revoke all on table public.performance_reviews from anon, authenticated;

-- Read access. Row visibility is decided by the policies below.
grant select on table public.employees to authenticated;
grant select on table public.review_settings to authenticated;
grant select on table public.performance_reviews to authenticated;

-- Review writes are limited to specific columns.
--   INSERT: no reviewer_id (the trigger derives it from auth.uid(), so a client
--           that tries to send one is rejected), no id, no timestamps.
--   UPDATE: only the scores and the feedback. The review's identity columns
--           (employee_id, review_month, reviewer_id) can not be changed at all.
-- There is no DELETE grant anywhere.
grant insert (employee_id, review_month, output_quality, attendance, teamwork, feedback)
  on table public.performance_reviews to authenticated;
grant update (output_quality, attendance, teamwork, feedback)
  on table public.performance_reviews to authenticated;

-- ---------------------------------------------------------------------------
-- employees: read-only through the API.
-- ---------------------------------------------------------------------------
create policy employees_select_own_or_manager
  on public.employees
  for select
  to authenticated
  using (
    auth_user_id = (select auth.uid())
    or (select private.is_manager())
  );

-- ---------------------------------------------------------------------------
-- review_settings: every signed-in user may read the review window. It holds
-- no personal data. No write policy exists, and no write privilege is granted.
-- ---------------------------------------------------------------------------
create policy review_settings_select_authenticated
  on public.review_settings
  for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- performance_reviews
-- ---------------------------------------------------------------------------
create policy performance_reviews_select_own_or_manager
  on public.performance_reviews
  for select
  to authenticated
  using (
    employee_id = (select private.current_employee_id())
    or (select private.is_manager())
  );

-- Defence in depth: the guard trigger already derives reviewer_id and checks
-- the manager role; this policy re-checks both on the final row.
create policy performance_reviews_insert_manager
  on public.performance_reviews
  for insert
  to authenticated
  with check (
    (select private.is_manager())
    and reviewer_id = (select private.current_employee_id())
  );

create policy performance_reviews_update_manager
  on public.performance_reviews
  for update
  to authenticated
  using ((select private.is_manager()))
  with check ((select private.is_manager()));

-- No delete policy (and no DELETE privilege): reviews are never deleted by users.

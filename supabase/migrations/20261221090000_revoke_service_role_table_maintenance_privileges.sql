-- service_role: drop the four default privileges it does not use on the core tables.
--
-- Supabase's default privileges give service_role TRUNCATE, REFERENCES, TRIGGER
-- and MAINTAIN on every new table in `public`. On the three core tables it holds
-- nothing else (no SELECT, INSERT, UPDATE or DELETE), and nothing in the app,
-- the Edge Function, the SQL functions or the tests needs these four:
--   * The Edge Function reads employees and reviews as the signed-in user, and
--     writes only through start_ai_generation / create_ai_insight_draft
--     (SECURITY DEFINER) and column grants on ai_insight_generations.
--   * TRIGGER and REFERENCES are only checked when a trigger or foreign key is
--     created (DDL), never when rows change. Foreign key checks and the guard
--     triggers run with the table owner's rights.
--   * TRUNCATE and MAINTAIN (VACUUM, ANALYZE, REINDEX, CLUSTER, REFRESH, LOCK)
--     are not used by any code path. Migrations and test setup run as postgres.
--
-- Only these four privileges on these three tables are revoked. authenticated
-- keeps its SELECT grant. Policies and column grants are not touched.
-- MAINTAIN needs PostgreSQL 17 or later (supabase/config.toml: major_version 17).
revoke truncate, references, trigger, maintain
  on table public.employees, public.performance_reviews, public.review_settings
  from service_role;

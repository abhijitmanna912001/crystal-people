-- AI insights: tables for generated performance insights and their audit log.
--
-- Synthetic demo application. This migration only creates the structure. Row
-- Level Security is enabled on both tables and every privilege is revoked, so
-- until a later migration adds grants and policies the Data API roles can read
-- and write nothing. The hash and staleness functions follow in the next
-- migration; grants, policies and the transition guards come after that.
--
-- Two tables, split by who may see them:
--   * ai_insights            what an employee may eventually see: the approved,
--                            manager-edited text and its freshness data.
--   * ai_insight_generations manager-only audit log of each model run: the
--                            original AI output, model, token use and errors.
-- Column grants apply to a ROLE, and managers and employees share the
-- `authenticated` role, so the pre-edit AI text lives in its own table.
-- Neither table stores prompts, review text or raw upstream error bodies.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.insight_status as enum ('draft', 'approved', 'rejected', 'superseded');
create type public.insight_generation_status as enum ('running', 'succeeded', 'failed');

-- ---------------------------------------------------------------------------
-- ai_insight_generations: one row per model run (manager-only).
-- ---------------------------------------------------------------------------
create table public.ai_insight_generations (
  id uuid primary key default gen_random_uuid(),
  -- The employee the insight is about. Deleting them deletes their insight data.
  employee_id uuid not null references public.employees (id) on delete cascade,
  -- The manager who asked for it. Never deleted out from under the audit log.
  requested_by uuid not null references public.employees (id) on delete restrict,
  status public.insight_generation_status not null default 'running',
  -- A stable machine code (for example 'upstream_unavailable'), never raw text.
  error_code text,
  model text,
  prompt_version text,
  schema_version text,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  -- The model's validated output, exactly as returned. Never edited afterwards.
  generated_content jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint ai_insight_generations_error_code_format
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  constraint ai_insight_generations_model_length
    check (model is null or char_length(model) between 1 and 100),
  constraint ai_insight_generations_prompt_version_length
    check (prompt_version is null or char_length(prompt_version) between 1 and 50),
  constraint ai_insight_generations_schema_version_length
    check (schema_version is null or char_length(schema_version) between 1 and 50),
  constraint ai_insight_generations_input_tokens_range
    check (input_tokens is null or input_tokens >= 0),
  constraint ai_insight_generations_output_tokens_range
    check (output_tokens is null or output_tokens >= 0),
  constraint ai_insight_generations_latency_range
    check (latency_ms is null or latency_ms >= 0),
  constraint ai_insight_generations_content_shape
    check (
      generated_content is null
      or (jsonb_typeof(generated_content) = 'object' and octet_length(generated_content::text) <= 40000)
    ),
  -- A run is in exactly one of three shapes.
  constraint ai_insight_generations_running_has_no_result
    check (status <> 'running' or (generated_content is null and error_code is null)),
  constraint ai_insight_generations_succeeded_has_output
    check (status <> 'succeeded' or (generated_content is not null and model is not null and error_code is null)),
  constraint ai_insight_generations_failed_has_code
    check (status <> 'failed' or (error_code is not null and generated_content is null))
);

-- At most one run in flight per employee: a double click can not start two.
create unique index ai_insight_generations_one_running_idx
  on public.ai_insight_generations (employee_id)
  where status = 'running';

-- Cooldown and daily-cap lookups.
create index ai_insight_generations_requested_by_created_at_idx
  on public.ai_insight_generations (requested_by, created_at desc);
create index ai_insight_generations_employee_id_created_at_idx
  on public.ai_insight_generations (employee_id, created_at desc);

comment on table public.ai_insight_generations is
  'Manager-only audit log of AI insight runs. Holds the original model output and usage, never prompts, review text or raw upstream errors.';
comment on column public.ai_insight_generations.error_code is
  'Stable machine code for a failed run. Never raw upstream text.';
comment on column public.ai_insight_generations.generated_content is
  'The validated model output as returned. Written once, never edited.';

-- ---------------------------------------------------------------------------
-- ai_insights: the insight an employee may see once it is approved.
-- ---------------------------------------------------------------------------
create table public.ai_insights (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  -- The run that produced it. One insight per run. No cascade of its own: the
  -- generation row only disappears together with the employee, and NO ACTION
  -- lets both rows go in the same statement.
  generation_id uuid not null unique references public.ai_insight_generations (id),
  status public.insight_status not null default 'draft',
  -- The text an employee sees: the AI draft, as edited by the manager.
  content jsonb not null,
  -- 'v1:' + sha256 of the employee's latest 12 reviews when this was generated
  -- (see private.review_source_hash). If the reviews change, the hash no longer
  -- matches and the insight is out of date.
  source_review_hash text not null,
  source_review_count smallint not null,
  source_first_month date not null,
  source_last_month date not null,
  -- Set when a review this insight was built from changes. Never cleared.
  stale_at timestamptz,
  created_by uuid not null references public.employees (id) on delete restrict,
  approved_by uuid references public.employees (id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint ai_insights_source_review_hash_format
    check (source_review_hash ~ '^v1:[0-9a-f]{64}$'),
  -- The hash covers at most the latest 12 reviews, and generation needs two.
  constraint ai_insights_source_review_count_range
    check (source_review_count between 2 and 12),
  constraint ai_insights_source_first_month_is_first_of_month
    check (source_first_month = date_trunc('month', source_first_month)::date),
  constraint ai_insights_source_last_month_is_first_of_month
    check (source_last_month = date_trunc('month', source_last_month)::date),
  constraint ai_insights_source_month_order
    check (source_first_month < source_last_month),
  constraint ai_insights_approved_has_approver
    check (status <> 'approved' or (approved_by is not null and approved_at is not null)),
  -- Exactly the four sections of content schema v1, with the right JSON types.
  -- Item-level rules (counts, evidence) are checked by the application code.
  constraint ai_insights_content_shape
    check (
      jsonb_typeof(content) = 'object'
      and content ?& array['summary', 'strengths', 'improvementAreas', 'nextMonthGoals']
      and (content - 'summary' - 'strengths' - 'improvementAreas' - 'nextMonthGoals') = '{}'::jsonb
      and jsonb_typeof(content -> 'summary') = 'string'
      and jsonb_typeof(content -> 'strengths') = 'array'
      and jsonb_typeof(content -> 'improvementAreas') = 'array'
      and jsonb_typeof(content -> 'nextMonthGoals') = 'array'
      and octet_length(content::text) <= 20000
    )
);

-- One draft and one approved insight per employee at most. Rejected and
-- superseded rows are history and may repeat.
create unique index ai_insights_one_draft_idx
  on public.ai_insights (employee_id)
  where status = 'draft';
create unique index ai_insights_one_approved_idx
  on public.ai_insights (employee_id)
  where status = 'approved';

create index ai_insights_employee_id_created_at_idx
  on public.ai_insights (employee_id, created_at desc);
create index ai_insights_created_by_idx on public.ai_insights (created_by);
create index ai_insights_approved_by_idx on public.ai_insights (approved_by);

comment on table public.ai_insights is
  'AI performance insights. An employee sees one only while it is approved, current and unchanged since generation.';
comment on column public.ai_insights.content is
  'Insight text shown to the employee: the AI draft after manager edits. The original lives in ai_insight_generations.';
comment on column public.ai_insights.source_review_hash is
  'v1: plus sha256 of the employee''s latest 12 reviews at generation time. Compared with private.review_source_hash.';
comment on column public.ai_insights.stale_at is
  'Set when one of the employee''s reviews changed after generation. Never cleared.';

-- ---------------------------------------------------------------------------
-- updated_at is always set by the database (function from the review guards).
-- ---------------------------------------------------------------------------
create trigger ai_insight_generations_set_updated_at
  before update on public.ai_insight_generations
  for each row execute function private.set_updated_at();

create trigger ai_insights_set_updated_at
  before update on public.ai_insights
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: enabled, nothing granted yet.
-- ---------------------------------------------------------------------------
alter table public.ai_insight_generations enable row level security;
alter table public.ai_insights enable row level security;

revoke all on table public.ai_insight_generations from anon, authenticated;
revoke all on table public.ai_insights from anon, authenticated;

-- Core schema: roles, employees, monthly performance reviews, review settings.
--
-- Synthetic demo application. Row Level Security is enabled on every table and
-- all access is revoked here. Policies and grants arrive in a later migration,
-- so until then the Data API roles can read and write nothing.
--
-- Month columns are `date` values on the first day of the month. The app's
-- "YYYY-MM" MonthKey maps to and from them in features/*/mappers.ts.

-- ---------------------------------------------------------------------------
-- Role enum. The ONLY trusted source of a user's role is employees.role.
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('manager', 'employee');

-- ---------------------------------------------------------------------------
-- employees
-- ---------------------------------------------------------------------------
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  -- Link to the login account. Nullable: not every employee has a login.
  -- SET NULL (not CASCADE) so deleting a login never deletes the person or
  -- their review history.
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text not null,
  name text not null,
  department text not null,
  job_title text not null,
  start_month date not null,
  role public.app_role not null default 'employee',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint employees_email_format
    check (email = lower(email) and email !~ '\s' and char_length(email) between 3 and 254 and position('@' in email) > 1),
  constraint employees_email_unique unique (email),
  constraint employees_name_length check (char_length(btrim(name, E' \t\r\n\f\v')) between 1 and 200),
  constraint employees_department_length check (char_length(btrim(department, E' \t\r\n\f\v')) between 1 and 100),
  constraint employees_job_title_length check (char_length(btrim(job_title, E' \t\r\n\f\v')) between 1 and 200),
  constraint employees_start_month_is_first_of_month
    check (start_month = date_trunc('month', start_month)::date)
);

comment on table public.employees is
  'People in the demo organisation. employees.role is the trusted source of authorization roles.';
comment on column public.employees.auth_user_id is
  'auth.users.id of this person''s login, or null when they have no login.';

-- ---------------------------------------------------------------------------
-- review_settings: a true singleton describing the reviewable period.
-- ---------------------------------------------------------------------------
create table public.review_settings (
  -- `id` can only ever be true, and it is the primary key: one row at most.
  id boolean primary key default true,
  period_start date not null,
  reference_month date not null,

  constraint review_settings_singleton check (id),
  constraint review_settings_period_start_is_first_of_month
    check (period_start = date_trunc('month', period_start)::date),
  constraint review_settings_reference_month_is_first_of_month
    check (reference_month = date_trunc('month', reference_month)::date),
  constraint review_settings_range check (period_start <= reference_month)
);

comment on table public.review_settings is
  'Single row: first and last reviewable month. Read-only for application users.';

-- ---------------------------------------------------------------------------
-- performance_reviews: one manager review of one employee for one month.
-- ---------------------------------------------------------------------------
create table public.performance_reviews (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  review_month date not null,
  output_quality smallint not null,
  attendance smallint not null,
  teamwork smallint not null,
  feedback text not null,
  -- The manager who wrote the review. Deliberately NO default: a trigger
  -- derives it from auth.uid() (see the review_guards migration), so a client
  -- can never choose or forge it.
  reviewer_id uuid not null references public.employees (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint performance_reviews_employee_month_unique unique (employee_id, review_month),
  constraint performance_reviews_month_is_first_of_month
    check (review_month = date_trunc('month', review_month)::date),
  constraint performance_reviews_output_quality_range check (output_quality between 1 and 5),
  constraint performance_reviews_attendance_range check (attendance between 1 and 5),
  constraint performance_reviews_teamwork_range check (teamwork between 1 and 5),
  constraint performance_reviews_feedback_length
    check (char_length(btrim(feedback, E' \t\r\n\f\v')) between 1 and 1000)
);

create index performance_reviews_review_month_idx on public.performance_reviews (review_month);
create index performance_reviews_reviewer_id_idx on public.performance_reviews (reviewer_id);

comment on table public.performance_reviews is
  'Monthly review scores (1-5) and feedback. At most one per employee and month.';
comment on column public.performance_reviews.reviewer_id is
  'employees.id of the reviewing manager. Set by a trigger from auth.uid(); never from client input.';

-- ---------------------------------------------------------------------------
-- Row Level Security: enabled everywhere, nothing granted yet.
-- ---------------------------------------------------------------------------
alter table public.employees enable row level security;
alter table public.review_settings enable row level security;
alter table public.performance_reviews enable row level security;

revoke all on table public.employees from anon, authenticated;
revoke all on table public.review_settings from anon, authenticated;
revoke all on table public.performance_reviews from anon, authenticated;

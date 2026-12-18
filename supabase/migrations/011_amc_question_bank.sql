-- Adaptive Math Coach — Q1: verified question bank (foundation only).
-- Idempotent. CREATE + GRANT in one file. Only amc_* objects are touched.
-- No runtime DDL, no DELETE grants: the app checks to_regclass and fails open.

create table if not exists amc_question_bank (
  id uuid primary key,
  content_hash text not null unique,
  kind text not null check (kind in ('mcq','short','scaffold')),
  lc_id text not null,
  lc_ids text[] not null default '{}',
  grade text not null,
  lc_grade text null,
  jurisdiction text null,
  standard_codes text[] not null default '{}',
  lang text not null default 'en',
  question text not null,
  options jsonb null,
  answer text not null,
  explanation text not null,
  body jsonb null,
  misconception_id text null,
  difficulty_est smallint not null check (difficulty_est between 1 and 5),
  difficulty_p real null,
  status text not null default 'candidate'
    check (status in ('candidate','verified','retired')),
  retire_reason text null,
  validation jsonb not null default '{}'::jsonb,
  gen_model text null,
  gen_prompt_version text null,
  gen_source text null check (gen_source in ('server','byok','backfill')),
  origin text null check (origin in ('diagnostic','practice','study_sheet','backfill')),
  reports_count integer not null default 0,
  created_at timestamptz not null default now(),
  verified_at timestamptz null,
  retired_at timestamptz null,
  updated_at timestamptz not null default now()
);

create index if not exists amc_question_bank_serve_idx
  on amc_question_bank (lc_id, kind, difficulty_est)
  where status = 'verified';
create index if not exists amc_question_bank_status_created_idx
  on amc_question_bank (status, created_at);
create index if not exists amc_question_bank_coverage_idx
  on amc_question_bank (grade, jurisdiction)
  where status = 'verified';

create table if not exists amc_question_bank_stats (
  item_id uuid primary key references amc_question_bank(id),
  shown integer not null default 0,
  answered integer not null default 0,
  correct integer not null default 0,
  strong_answered integer not null default 0,
  strong_correct integer not null default 0,
  hint_used integer not null default 0,
  ms_n integer not null default 0,
  ms_sum bigint not null default 0,
  option_counts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists amc_question_attempts (
  id bigserial primary key,
  item_id uuid not null,
  learner_id uuid null,
  session_id uuid null,
  lc_id text not null,
  surface text not null check (surface in ('diagnostic','practice','scaffold')),
  served_at timestamptz null,
  answered boolean not null default false,
  correct boolean null,
  chosen_idx smallint null,
  used_hint boolean not null default false,
  prior_mean real null,
  active_ms integer null
);

create index if not exists amc_question_attempts_learner_item_idx
  on amc_question_attempts (learner_id, item_id);
create index if not exists amc_question_attempts_session_item_idx
  on amc_question_attempts (session_id, item_id);
create index if not exists amc_question_attempts_item_served_idx
  on amc_question_attempts (item_id, served_at);

create table if not exists amc_question_reports (
  id bigserial primary key,
  item_id uuid not null,
  learner_id uuid null,
  session_id uuid null,
  reason text not null check (reason in
    ('wrong_answer','unclear','typo','too_easy','too_hard','other')),
  created_at timestamptz not null default now()
);

create unique index if not exists amc_question_reports_item_actor_uidx
  on amc_question_reports (item_id, coalesce(learner_id, session_id));

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    grant select, insert, update on amc_question_bank to amc_app;
    grant select, insert, update on amc_question_bank_stats to amc_app;
    grant select, insert on amc_question_attempts to amc_app;
    grant select, insert on amc_question_reports to amc_app;
    grant usage, select on sequence amc_question_attempts_id_seq to amc_app;
    grant usage, select on sequence amc_question_reports_id_seq to amc_app;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on amc_question_bank from anon;
    revoke all on amc_question_bank_stats from anon;
    revoke all on amc_question_attempts from anon;
    revoke all on amc_question_reports from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on amc_question_bank from authenticated;
    revoke all on amc_question_bank_stats from authenticated;
    revoke all on amc_question_attempts from authenticated;
    revoke all on amc_question_reports from authenticated;
  end if;
end
$$;

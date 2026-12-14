-- Adaptive Math Coach — T1: raw time-on-task logging and per-learner pace.
-- Idempotent. CREATE + GRANT in one file. Only amc_* objects are touched.
-- No runtime DDL: the app checks to_regclass and fails open if this is absent.

create table if not exists amc_time_events (
  id bigserial primary key,
  client_event_id uuid not null unique,
  learner_id uuid null,
  session_id uuid null,
  surface text not null check (surface in ('diagnostic','practice','scaffold','study_sheet','tutor')),
  lc_id text null,
  item_ref uuid null,
  item_no smallint null,
  served_at timestamptz null,
  answered_at timestamptz null,
  active_ms integer not null check (active_ms >= 0),
  wall_ms integer not null check (wall_ms >= 0),
  idle_ms integer not null default 0,
  hidden_ms integer not null default 0,
  interactions integer not null default 0,
  outcome text not null check (outcome in ('correct','wrong','skipped','abandoned','viewed')),
  used_hint boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists amc_time_events_learner_lc_idx
  on amc_time_events (learner_id, lc_id, created_at);
create index if not exists amc_time_events_learner_created_idx
  on amc_time_events (learner_id, created_at);
create index if not exists amc_time_events_session_idx
  on amc_time_events (session_id);

create table if not exists amc_learner_pace (
  learner_id uuid not null,
  lc_id text not null,
  kind text not null check (kind in ('item','instruction')),
  n integer not null default 0,
  mean_ln double precision not null default 0,
  m2_ln double precision not null default 0,
  last_at timestamptz not null default now(),
  primary key (learner_id, lc_id, kind)
);

create table if not exists amc_pace_population (
  grade_band text not null,
  domain text not null,
  kind text not null check (kind in ('item','instruction')),
  n integer not null default 0,
  median_sec double precision not null,
  p25_sec double precision not null,
  p75_sec double precision not null,
  mean_ln double precision not null,
  sd_ln double precision not null,
  refreshed_at timestamptz not null default now(),
  primary key (grade_band, domain, kind)
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    grant select, insert on amc_time_events to amc_app;
    grant usage, select on sequence amc_time_events_id_seq to amc_app;
    grant select, insert, update on amc_learner_pace to amc_app;
    grant select, insert, update on amc_pace_population to amc_app;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on amc_time_events from anon;
    revoke all on amc_learner_pace from anon;
    revoke all on amc_pace_population from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on amc_time_events from authenticated;
    revoke all on amc_learner_pace from authenticated;
    revoke all on amc_pace_population from authenticated;
  end if;
end
$$;

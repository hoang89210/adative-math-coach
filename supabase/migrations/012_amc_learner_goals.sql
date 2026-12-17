-- F3: one active learning goal per learner. Idempotent. amc_* only.
-- T4 will add parent PIN, daily minutes and more target kinds on this table.

create table if not exists amc_learner_goals (
  learner_id uuid primary key,
  target_kind text not null default 'standard' check (target_kind in ('standard')),
  target_id text not null,
  target_code text not null,
  target_label text not null,
  jurisdiction text not null,
  deadline date not null,
  created_by text not null default 'student' check (created_by in ('student','parent','teacher')),
  parent_pin_hash text null,
  status text not null default 'active' check (status in ('active','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    grant select, insert, update on amc_learner_goals to amc_app;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on amc_learner_goals from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on amc_learner_goals from authenticated;
  end if;
end
$$;

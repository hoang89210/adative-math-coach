create table if not exists amc_scaffold_attempts (
  id bigserial primary key,
  learner_id uuid not null,
  component_id text not null,
  step_id int not null,
  result text not null,
  used_hint boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists amc_scaffold_attempts_learner_idx
  on amc_scaffold_attempts (learner_id, component_id, created_at);

-- Adaptive Math Coach — TD2 parent PIN column on amc_learner_goals,
-- idempotent unique expression index on amc_question_reports, and
-- sequence ACL cleanup for amc_events_id_seq / amc_scaffold_attempts_id_seq.
-- Idempotent. CREATE / ALTER ADD COLUMN / REVOKE / GRANT only; no DROP, no DELETE.
-- Only amc_* objects are touched; never schema drill or monitor.

alter table if exists amc_learner_goals
  add column if not exists parent_pin_hash text null;

create unique index if not exists amc_question_reports_item_actor_uidx
  on amc_question_reports (item_id, coalesce(learner_id, session_id));

do $$
declare
  seq text;
begin
  if to_regclass('amc_learner_goals') is not null then
    if exists (select 1 from pg_roles where rolname = 'amc_app') then
      grant select, insert, update on amc_learner_goals to amc_app;
    end if;
    if exists (select 1 from pg_roles where rolname = 'anon') then
      revoke all on amc_learner_goals from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      revoke all on amc_learner_goals from authenticated;
    end if;
  end if;

  foreach seq in array array[
    'amc_events_id_seq',
    'amc_scaffold_attempts_id_seq'
  ] loop
    if to_regclass(seq) is not null then
      if exists (select 1 from pg_roles where rolname = 'amc_app') then
        execute format('grant usage, select on sequence %I to amc_app', seq);
      end if;
      if exists (select 1 from pg_roles where rolname = 'anon') then
        execute format('revoke all on sequence %I from anon', seq);
      end if;
      if exists (select 1 from pg_roles where rolname = 'authenticated') then
        execute format('revoke all on sequence %I from authenticated', seq);
      end if;
    end if;
  end loop;
end
$$;

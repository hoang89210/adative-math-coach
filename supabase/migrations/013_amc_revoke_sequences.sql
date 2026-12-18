-- Adaptive Math Coach — ACL fix: revoke anon/authenticated on the bigserial
-- sequences created by 010/011 (those files only revoked the tables).
-- Idempotent. REVOKE / GRANT only; no DROP, no DELETE. Only amc_* sequences
-- are touched; never schema drill/monitor.
--
-- Supabase default privileges on schema public give anon/authenticated ALL on
-- every new table AND sequence, so each sequence needs its own REVOKE.
-- Pattern: guarded like 010/011/012 so this also runs where the roles or the
-- sequences do not exist yet (local, throwaway Postgres).

do $$
declare
  seq text;
begin
  foreach seq in array array[
    'amc_time_events_id_seq',
    'amc_question_attempts_id_seq',
    'amc_question_reports_id_seq'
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

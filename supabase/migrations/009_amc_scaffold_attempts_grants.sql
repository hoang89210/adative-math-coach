-- Adaptive Math Coach — runtime grants for amc_scaffold_attempts (table created by 006).
-- Safe to re-run. GRANT only; touches the amc_* namespace only. Applied by the
-- integration of main (scaffolding) + release/batch-dec04 (restricted amc_app role).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    grant select, insert on amc_scaffold_attempts to amc_app;
    grant usage, select on sequence amc_scaffold_attempts_id_seq to amc_app;
  end if;
end
$$;

-- Adaptive Math Coach — runtime grants for the classroom tables (004).
-- CREATE/GRANT only: no DROP, no DELETE statements, no RLS changes (003 does not
-- enable RLS on amc_* tables either). Idempotent: GRANT on an already-granted
-- privilege is a no-op. Touches only amc_* tables; never schema drill/monitor.
--
-- The app no longer issues CREATE TABLE at runtime for these tables (the
-- restricted amc_app role has no CREATE privilege), so 004 + this file must be
-- applied before the classroom API works on a database with that role.
--
-- Guarded like 003 so it also runs where amc_app does not exist (local,
-- Supabase default roles only). Tables are only granted if they exist.
-- Privileges match what the app does: select/insert/update/delete as in 003
-- (the foreign keys are ON DELETE CASCADE, so delete is kept for cleanup).

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    if to_regclass('amc_classes') is not null then
      grant select, insert, update, delete on table amc_classes to amc_app;
    end if;
    if to_regclass('amc_class_learners') is not null then
      grant select, insert, update, delete on table amc_class_learners to amc_app;
    end if;
    if to_regclass('amc_class_assignments') is not null then
      grant select, insert, update, delete on table amc_class_assignments to amc_app;
    end if;
  end if;
end
$$;

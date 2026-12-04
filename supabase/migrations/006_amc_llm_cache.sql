-- Adaptive Math Coach — persistent LLM response cache (Phase 1.2)
-- Safe to re-run. CREATE / GRANT only. Touches the amc_* namespace only
-- (the DB is shared with other apps: never touch other schemas).
--
-- The app does NOT create this table at runtime (no ensureTables DDL): the
-- restricted `amc_app` role cannot run DDL, so apply this migration first.
-- Until it is applied every cache read/write fails fast and generation just
-- falls through to the LLM (cache errors never break a request).
--
--   cache_key   sha256 hex of (cache version, model, temperature, system, user)
--               — see src/lib/llm-cache.ts. It never contains an API key.
--   response    the parsed JSON object the LLM returned
--   expires_at  created_at + 14 days (TTL is enforced on read; expired rows
--               are overwritten the next time the same prompt is generated)

create table if not exists amc_llm_cache (
  cache_key text primary key,
  response jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '14 days')
);

create index if not exists amc_llm_cache_expires_idx
  on amc_llm_cache (expires_at);

-- Runtime role used by the deployed app on the shared DB (same guard as
-- 003). The app only reads, inserts and upserts; no DELETE is needed.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'amc_app') then
    grant select, insert, update on table amc_llm_cache to amc_app;
  end if;
end
$$;

import { createHash } from "crypto";
import { dbEnabled, dbQuery } from "@/lib/db/client";

const TTL_DAYS = 14;
const memory = new Map<string, { value: unknown; expiresAt: number }>();
let hits = 0;
let misses = 0;
let ensured = false;

export function llmCacheStats() {
  return { hits, misses, ttlDays: TTL_DAYS };
}

export function llmCacheKey(parts: {
  model: string;
  system: string;
  user: string;
  temperature: number;
}) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function ensureTable() {
  if (!dbEnabled() || ensured) return;
  await dbQuery(`create table if not exists amc_llm_cache (
    cache_key text primary key,
    response jsonb not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
  )`);
  ensured = true;
}

export async function readLlmCache<T>(key: string): Promise<T | null> {
  const local = memory.get(key);
  if (local && local.expiresAt > Date.now()) {
    hits += 1;
    return local.value as T;
  }
  if (!dbEnabled()) {
    misses += 1;
    return null;
  }
  try {
    await ensureTable();
    const { rows } = await dbQuery<{ response: T }>(
      `select response from amc_llm_cache
       where cache_key = $1 and expires_at > now()`,
      [key],
    );
    if (!rows[0]) {
      misses += 1;
      return null;
    }
    memory.set(key, {
      value: rows[0].response,
      expiresAt: Date.now() + TTL_DAYS * 86_400_000,
    });
    hits += 1;
    return rows[0].response;
  } catch {
    misses += 1;
    return null;
  }
}

export async function writeLlmCache(key: string, value: unknown) {
  memory.set(key, {
    value,
    expiresAt: Date.now() + TTL_DAYS * 86_400_000,
  });
  if (!dbEnabled()) return;
  try {
    await ensureTable();
    await dbQuery(
      `insert into amc_llm_cache (cache_key, response, expires_at)
       values ($1, $2::jsonb, now() + interval '14 days')
       on conflict (cache_key) do update set
         response = excluded.response,
         created_at = now(),
         expires_at = excluded.expires_at`,
      [key, JSON.stringify(value)],
    );
  } catch {
    // Cache must never block a model call.
  }
}

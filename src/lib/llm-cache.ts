import { createHash } from "node:crypto";
import { dbEnabled, dbQuery } from "./db/client";
import { logError } from "./log-safe";

/**
 * Persistent LLM response cache (table `amc_llm_cache`, migration 006).
 *
 *   key  = sha256(version, model, temperature, system, user)
 *   TTL  = 14 days (enforced on read)
 *
 * Safety rules:
 *  - the key hashes the prompt text only — never an API key or request header
 *  - cache errors NEVER break generation: any store failure is swallowed
 *    (logged without details) and the LLM is called as if there were no cache
 *  - no runtime DDL: the table comes from supabase/migrations/006; until it
 *    exists the store errors and we back off for a minute instead of paying
 *    a failing query on every request
 *  - failed LLM calls are never cached
 */

export const LLM_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const LLM_CACHE_ERROR_BACKOFF_MS = 60 * 1000;
/** Bump to invalidate every previously cached response. */
export const LLM_CACHE_VERSION = "amc-llm-cache-v1";

export type LlmCacheKeyParts = {
  model: string;
  system: string;
  user: string;
  temperature: number;
};

export function computeLlmCacheKey(parts: LlmCacheKeyParts): string {
  // JSON array => unambiguous framing (no field-boundary collisions).
  const payload = JSON.stringify([
    LLM_CACHE_VERSION,
    parts.model,
    parts.temperature,
    parts.system,
    parts.user,
  ]);
  return createHash("sha256").update(payload).digest("hex");
}

export interface LlmCacheStore {
  /** Unexpired cached response, or null on miss. */
  get(key: string, now: Date): Promise<unknown | null>;
  set(key: string, value: unknown, expiresAt: Date, now: Date): Promise<void>;
}

/** Postgres store (shared DB; table created by migration 006, not at runtime). */
export const pgLlmCacheStore: LlmCacheStore = {
  async get(key, now) {
    const res = await dbQuery<{ response: unknown }>(
      "select response from amc_llm_cache where cache_key = $1 and expires_at > $2::timestamptz",
      [key, now.toISOString()],
    );
    return res.rows[0]?.response ?? null;
  },
  async set(key, value, expiresAt, now) {
    await dbQuery(
      `insert into amc_llm_cache (cache_key, response, created_at, expires_at)
       values ($1, $2::jsonb, $3::timestamptz, $4::timestamptz)
       on conflict (cache_key) do update
         set response = excluded.response,
             created_at = excluded.created_at,
             expires_at = excluded.expires_at`,
      [key, JSON.stringify(value), now.toISOString(), expiresAt.toISOString()],
    );
  },
};

export type LlmCacheStats = {
  hits: number;
  misses: number;
  errors: number;
  lastHitAt: string | null;
};

const stats: LlmCacheStats = { hits: 0, misses: 0, errors: 0, lastHitAt: null };
let backoffUntil = 0;

export function getLlmCacheStats(): LlmCacheStats {
  return { ...stats };
}

let storeOverride: LlmCacheStore | null = null;

/** Test-only: replace the Postgres store (null restores it). */
export function setLlmCacheStoreForTests(store: LlmCacheStore | null) {
  storeOverride = store;
}

/** Test-only reset of counters and the error back-off. */
export function resetLlmCacheForTests() {
  stats.hits = 0;
  stats.misses = 0;
  stats.errors = 0;
  stats.lastHitAt = null;
  backoffUntil = 0;
}

/** LLM_CACHE=0 / false / off disables the cache. */
export function llmCacheEnabled(): boolean {
  const v = process.env.LLM_CACHE?.trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off") return false;
  return storeOverride !== null || dbEnabled();
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export type GetCachedOrCallOptions = {
  store?: LlmCacheStore;
  /** Clock override for tests. */
  now?: () => Date;
  ttlMs?: number;
  /** Skip the read (regenerate) but still refresh the stored response. */
  refresh?: boolean;
  /** Force on/off; default = llmCacheEnabled(). */
  enabled?: boolean;
  /** Only store responses that pass (e.g. skip unusable / empty answers). */
  shouldStore?: (value: unknown) => boolean;
};

/**
 * Return the cached response for these prompt parts, or run `call` and store
 * its result. `call` errors propagate (and are not cached); cache errors do not.
 */
export async function getCachedOrCall<T>(
  parts: LlmCacheKeyParts,
  call: () => Promise<T>,
  opts: GetCachedOrCallOptions = {},
): Promise<T> {
  const enabled = opts.enabled ?? llmCacheEnabled();
  const nowFn = opts.now ?? (() => new Date());
  if (!enabled || nowFn().getTime() < backoffUntil) {
    return call();
  }
  const store = opts.store ?? storeOverride ?? pgLlmCacheStore;
  const key = computeLlmCacheKey(parts);

  const noteStoreError = (err: unknown) => {
    stats.errors += 1;
    backoffUntil = nowFn().getTime() + LLM_CACHE_ERROR_BACKOFF_MS;
    // Message only (the pg error text has no prompt / key material); never
    // the key, the prompt, or the response.
    logError("llm cache unavailable, calling the model directly", {
      error: err instanceof Error ? err.message.slice(0, 200) : "unknown",
    });
  };

  if (!opts.refresh) {
    try {
      const hit = await store.get(key, nowFn());
      if (isPlainObject(hit)) {
        stats.hits += 1;
        stats.lastHitAt = nowFn().toISOString();
        return hit as T;
      }
    } catch (err) {
      noteStoreError(err);
      return call();
    }
  }

  stats.misses += 1;
  const value = await call();
  if (isPlainObject(value) && (opts.shouldStore?.(value) ?? true)) {
    try {
      const now = nowFn();
      await store.set(
        key,
        value,
        new Date(now.getTime() + (opts.ttlMs ?? LLM_CACHE_TTL_MS)),
        now,
      );
    } catch (err) {
      noteStoreError(err);
    }
  }
  return value;
}
export const llmCacheKey = computeLlmCacheKey;

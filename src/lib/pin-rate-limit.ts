import type { QueryResult, QueryResultRow } from "pg";
import { dbEnabled, dbQuery, getDbQueryTimeoutMs, noteDbTimeout, withDbClient } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import {
  PIN_CODE_MAX_FAILURES,
  PIN_LOGIN_MAX_FAILURES,
  PIN_LOGIN_WINDOW_MS,
  type MemoryEntry,
  type PinRateLimitResult,
  clearMemoryFailures as clearMemory,
  combineRateLimitResults,
  inspectMemoryRateLimit as inspectMemory,
  pinLoginCodeRateKey,
  pinLoginRateKey,
  recordMemoryFailure as recordMemory,
  toRateLimitResult,
} from "@/lib/pin-rate-limit-core";

export {
  PIN_CODE_MAX_FAILURES,
  PIN_LOGIN_MAX_FAILURES,
  PIN_LOGIN_WINDOW_MS,
  getClientIp,
  pinLoginCodeRateKey,
  pinLoginRateKey,
  type PinRateLimitResult,
} from "@/lib/pin-rate-limit-core";

/**
 * Learner PIN login brute-force protection.
 *
 * Two layers, same 15-minute window (`PIN_LOGIN_WINDOW_MS`):
 *   - IP + learner code: 5 failures (`PIN_LOGIN_MAX_FAILURES`)
 *   - learner code only (any IP): 10 failures (`PIN_CODE_MAX_FAILURES`)
 * After either layer trips, a later correct PIN still receives 429 (the
 * login route checks both layers before verifying the PIN).
 *
 * A successful login (when not already locked) clears both buckets so typo
 * counts do not carry into the next session. During lockout we never reach
 * a successful verify, so an attacker can still lock a learner's code for
 * 15 minutes with 10 failures from rotating IPs — that is the tradeoff for
 * stopping IP-rotation brute force (temporary, not permanent).
 *
 * Preferred store is Postgres (`amc_rate_limits`) so the limit is shared
 * across Vercel serverless isolates. If the DB is unavailable, we fall
 * back to an in-memory map.
 *
 * In-memory fallback limitation: each serverless isolate has its own
 * memory, so counters do not aggregate across instances and are lost
 * on cold start. That is weaker protection; it is only a best-effort
 * backup until Postgres is reachable.
 */

/**
 * Grade 503 fix: the rate limiter is non-critical (memory fallback) and caps
 * its DB calls at RATE_LIMIT_QUERY_TIMEOUT_MS (1.5s). On a cold serverless
 * instance the cross-region connect alone can exceed 1.5s, and this local cap
 * then marked the WHOLE DB unavailable for 5s, so the grade route's session
 * save failed fast with 503 while the DB was healthy. The local cap timing out
 * says nothing about DB health, so it no longer trips the global cooldown;
 * real DB errors are still reported by dbQuery / withDbClient themselves.
 */
function noteRateLimitDbError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err ?? "");
  if (/timed out after \d+ms/i.test(message)) return;
  noteDbTimeout(err);
}

/** Short timeout so a hanging DB cannot stall login for the pool's 10s. */
export const RATE_LIMIT_QUERY_TIMEOUT_MS = 1_500;
/** After a failed ensure/query, skip the DB until this backoff elapses. */
export const RATE_LIMIT_ENSURE_BACKOFF_MS = 30_000;

const ENSURE_TABLE_SQL = `
create table if not exists amc_rate_limits (
  rate_key text primary key,
  window_started_at timestamptz not null,
  fail_count int not null default 0,
  updated_at timestamptz not null default now()
)
`;

let tableReady: Promise<boolean> | null = null;
let tableReadyOk = false;
let nextEnsureAt = 0;

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Create the rate-limit table at most once per isolate. The promise is
 * cached so concurrent logins share one attempt. Failures are cached with
 * a backoff so a hanging / down DB is not retried on every request.
 */
async function ensureRateLimitTable(): Promise<boolean> {
  if (!dbEnabled()) return false;
  if (tableReadyOk && tableReady) return tableReady;
  if (tableReady) return tableReady;
  if (Date.now() < nextEnsureAt) return false;

  tableReady = (async () => {
    try {
      // Existence check first: a runtime role without CREATE on the schema
      // fails `create table if not exists` even when the table exists.
      const { rows } = await withTimeout(
        dbQuery<{ t: string | null }>(`select to_regclass('amc_rate_limits')::text as t`),
        RATE_LIMIT_QUERY_TIMEOUT_MS,
        "checkRateLimitTable",
      );
      if (!rows[0]?.t) {
        await withTimeout(
          dbQuery(ENSURE_TABLE_SQL),
          RATE_LIMIT_QUERY_TIMEOUT_MS,
          "ensureRateLimitTable",
        );
      }
      tableReadyOk = true;
      return true;
    } catch (err) {
      tableReady = null;
      tableReadyOk = false;
      nextEnsureAt = Date.now() + RATE_LIMIT_ENSURE_BACKOFF_MS;
      noteRateLimitDbError(err);
      logError("amc_rate_limits ensure table failed", err);
      return false;
    }
  })();
  return tableReady;
}

const memoryStore = new Map<string, MemoryEntry>();

export function inspectMemoryRateLimit(
  key: string,
  now = Date.now(),
  maxFailures: number = PIN_LOGIN_MAX_FAILURES,
): PinRateLimitResult {
  return inspectMemory(memoryStore, key, now, maxFailures);
}

export function recordMemoryFailure(
  key: string,
  now = Date.now(),
  maxFailures: number = PIN_LOGIN_MAX_FAILURES,
) {
  return recordMemory(memoryStore, key, now, maxFailures);
}

export function clearMemoryFailures(key: string) {
  clearMemory(memoryStore, key);
}

async function dbCheck(
  key: string,
  maxFailures: number,
): Promise<PinRateLimitResult | null> {
  const ok = await ensureRateLimitTable();
  if (!ok) return null;
  try {
    const now = Date.now();
    const { rows } = await withTimeout(
      dbQuery<{
        window_started_at: Date | string;
        fail_count: number;
      }>(
        `select window_started_at, fail_count from amc_rate_limits where rate_key = $1`,
        [key],
      ),
      RATE_LIMIT_QUERY_TIMEOUT_MS,
      "rateLimitCheck",
    );
    const row = rows[0];
    if (!row) return toRateLimitResult(0, now, now, maxFailures);
    const start = new Date(row.window_started_at).getTime();
    return toRateLimitResult(Number(row.fail_count) || 0, start, now, maxFailures);
  } catch (err) {
    nextEnsureAt = Date.now() + RATE_LIMIT_ENSURE_BACKOFF_MS;
    noteRateLimitDbError(err);
      logError("amc_rate_limits check failed", err);
    return null;
  }
}

/**
 * Server-side cap for rate-limit WRITES (bug 10): at most
 * RATE_LIMIT_QUERY_TIMEOUT_MS and 500ms under the pool's client-side
 * query_timeout, so Postgres cancels (= rolls back) a slow write instead of
 * the client abandoning a statement that may still commit.
 */
function rateLimitWriteTimeoutMs(): number {
  return Math.max(100, Math.min(RATE_LIMIT_QUERY_TIMEOUT_MS, getDbQueryTimeoutMs() - 500));
}

type TxQuery = <R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) => Promise<QueryResult<R>>;

async function inWriteTx<T>(fn: (q: TxQuery) => Promise<T>): Promise<T> {
  return withDbClient(async (client) => {
    await client.query("begin");
    try {
      await client.query(`set local statement_timeout = ${rateLimitWriteTimeoutMs()}`);
      const out = await fn(<R extends QueryResultRow>(sql: string, params?: unknown[]) =>
        client.query<R>(sql, params),
      );
      await client.query("commit");
      return out;
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    }
  });
}

const INCREMENT_SQL = `insert into amc_rate_limits (rate_key, window_started_at, fail_count, updated_at)
         values ($1, $2, 1, $2)
         on conflict (rate_key) do update set
           fail_count = case
             when amc_rate_limits.window_started_at <= $3 then 1
             else amc_rate_limits.fail_count + 1
           end,
           window_started_at = case
             when amc_rate_limits.window_started_at <= $3 then $2
             else amc_rate_limits.window_started_at
           end,
           updated_at = $2`;

/**
 * Bug 10: check-and-increment as ONE conditional upsert per bucket, all
 * buckets in one transaction. The upsert locks the row, so concurrent
 * callers serialise; a bucket at its limit returns no row -> the whole
 * transaction rolls back (a refused request is counted nowhere).
 * Returns null when the DB is unavailable (caller falls back to memory).
 */
async function dbConsume(
  buckets: Array<{ key: string; max: number }>,
): Promise<PinRateLimitResult | null> {
  const ok = await ensureRateLimitTable();
  if (!ok) return null;
  class Refused extends Error {
    constructor(readonly result: PinRateLimitResult) {
      super("rate limited");
    }
  }
  try {
    return await inWriteTx(async (query) => {
      const now = new Date();
      const cutoff = new Date(now.getTime() - PIN_LOGIN_WINDOW_MS);
      const passed: PinRateLimitResult[] = [];
      for (const b of buckets) {
        const r = await query<{ window_started_at: Date | string; fail_count: number }>(
          `${INCREMENT_SQL}
           where amc_rate_limits.window_started_at <= $3 or amc_rate_limits.fail_count < $4
           returning window_started_at, fail_count`,
          [b.key, now, cutoff, b.max],
        );
        if (!r.rows[0]) {
          const cur = await query<{ window_started_at: Date | string; fail_count: number }>(
            `select window_started_at, fail_count from amc_rate_limits where rate_key = $1`,
            [b.key],
          );
          const row = cur.rows[0];
          const seen = toRateLimitResult(
            Number(row?.fail_count ?? b.max),
            row ? new Date(row.window_started_at).getTime() : now.getTime(),
            now.getTime(),
            b.max,
          );
          // the upsert refused it: report limited even if the window just rolled over
          throw new Refused({ ...seen, limited: true, remaining: 0, retryAfterSec: Math.max(1, seen.retryAfterSec) });
        }
        // count before this request, so the result reads like a pre-check
        const row = r.rows[0];
        passed.push(
          toRateLimitResult(Number(row.fail_count) - 1, new Date(row.window_started_at).getTime(), now.getTime(), b.max),
        );
      }
      return combineRateLimitResults(...passed);
    });
  } catch (err) {
    if (err instanceof Refused) return err.result;
    nextEnsureAt = Date.now() + RATE_LIMIT_ENSURE_BACKOFF_MS;
    noteRateLimitDbError(err);
    logError("amc_rate_limits consume failed", err);
    return null;
  }
}

async function dbRecordFailure(key: string): Promise<boolean> {
  const ok = await ensureRateLimitTable();
  if (!ok) return false;
  try {
    const now = new Date();
    const windowStartCutoff = new Date(now.getTime() - PIN_LOGIN_WINDOW_MS);
    await inWriteTx((query) => query(INCREMENT_SQL, [key, now, windowStartCutoff]));
    return true;
  } catch (err) {
    nextEnsureAt = Date.now() + RATE_LIMIT_ENSURE_BACKOFF_MS;
    noteRateLimitDbError(err);
      logError("amc_rate_limits increment failed", err);
    return false;
  }
}

async function dbClear(key: string): Promise<boolean> {
  const ok = await ensureRateLimitTable();
  if (!ok) return false;
  try {
    await inWriteTx((query) => query(`delete from amc_rate_limits where rate_key = $1`, [key]));
    return true;
  } catch (err) {
    nextEnsureAt = Date.now() + RATE_LIMIT_ENSURE_BACKOFF_MS;
    noteRateLimitDbError(err);
      logError("amc_rate_limits clear failed", err);
    return false;
  }
}

async function checkOne(
  key: string,
  maxFailures: number,
): Promise<PinRateLimitResult> {
  const fromDb = await dbCheck(key, maxFailures);
  if (fromDb) return fromDb;
  return inspectMemoryRateLimit(key, Date.now(), maxFailures);
}

export async function checkPinLoginLimits(
  ip: string,
  code: string,
): Promise<PinRateLimitResult> {
  const ipKey = pinLoginRateKey(ip, code);
  const codeKey = pinLoginCodeRateKey(code);
  const [ipLimit, codeLimit] = await Promise.all([
    checkOne(ipKey, PIN_LOGIN_MAX_FAILURES),
    checkOne(codeKey, PIN_CODE_MAX_FAILURES),
  ]);
  return combineRateLimitResults(ipLimit, codeLimit);
}

/** @deprecated use checkPinLoginLimits */
export async function checkPinLoginRateLimit(
  key: string,
  maxFailures: number = PIN_LOGIN_MAX_FAILURES,
): Promise<PinRateLimitResult> {
  return checkOne(key, maxFailures);
}

export async function recordPinLoginFailure(
  ip: string,
  code: string,
): Promise<void> {
  const ipKey = pinLoginRateKey(ip, code);
  const codeKey = pinLoginCodeRateKey(code);
  await Promise.all([dbRecordFailure(ipKey), dbRecordFailure(codeKey)]);
  // Always update memory so a subsequent request on this isolate still
  // sees the failure if the DB write was skipped or lagged.
  recordMemoryFailure(ipKey, Date.now(), PIN_LOGIN_MAX_FAILURES);
  recordMemoryFailure(codeKey, Date.now(), PIN_CODE_MAX_FAILURES);
}

export async function clearPinLoginFailures(
  ip: string,
  code: string,
): Promise<void> {
  const ipKey = pinLoginRateKey(ip, code);
  const codeKey = pinLoginCodeRateKey(code);
  await Promise.all([dbClear(ipKey), dbClear(codeKey)]);
  clearMemoryFailures(ipKey);
  clearMemoryFailures(codeKey);
}

/**
 * Generic request counter on the same infrastructure (amc_rate_limits table
 * shared across isolates, in-memory fallback, same 15-minute window
 * `PIN_LOGIN_WINDOW_MS`). Used to throttle evidence writes
 * (/api/diagnostic/grade). If ANY bucket is already at its limit the request
 * is refused and nothing is counted; otherwise every bucket is incremented.
 * Keys are namespaced by the caller (e.g. `grade:ip:...`) so they never
 * collide with PIN-login keys.
 */
export async function consumeRequestRateLimit(
  buckets: Array<{ key: string; max: number }>,
): Promise<PinRateLimitResult> {
  const fromDb = await dbConsume(buckets);
  if (fromDb) {
    // keep this isolate's memory in step for a later DB outage
    if (!fromDb.limited) for (const b of buckets) recordMemoryFailure(b.key, Date.now(), b.max);
    return fromDb;
  }
  // Memory fallback: check + record with no await in between (atomic per isolate).
  const now = Date.now();
  const combined = combineRateLimitResults(...buckets.map((b) => inspectMemoryRateLimit(b.key, now, b.max)));
  if (combined.limited) return combined;
  for (const b of buckets) recordMemoryFailure(b.key, now, b.max);
  return combined;
}

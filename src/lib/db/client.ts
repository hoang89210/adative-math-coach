import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { buildPoolConfig } from "./pool-config";

let pool: Pool | null = null;
let dbUnavailableUntil = 0;

// P13-B1: 2.5s was too short for a cold Vercel (US) -> Supabase (Singapore)
// connect on Preview. P17-B4: the first query after a cold connect pays the
// same cross-region TLS/round-trip cost, so the query cap is 8s too (env
// DB_QUERY_TIMEOUT_MS still overrides), and dbQuery retries once on a
// transient connection error.
export const DEFAULT_DB_CONNECT_TIMEOUT_MS = 8_000;
export const DEFAULT_DB_QUERY_TIMEOUT_MS = 8_000;
export const DEFAULT_DB_FAIL_BACKOFF_MS = 5_000;

function positiveEnvMs(name: string, fallback: number) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getDbConnectTimeoutMs() {
  return positiveEnvMs("DB_CONNECT_TIMEOUT_MS", DEFAULT_DB_CONNECT_TIMEOUT_MS);
}

export function getDbQueryTimeoutMs() {
  return positiveEnvMs("DB_QUERY_TIMEOUT_MS", DEFAULT_DB_QUERY_TIMEOUT_MS);
}

export function getDbFailBackoffMs() {
  return positiveEnvMs("DB_FAIL_BACKOFF_MS", DEFAULT_DB_FAIL_BACKOFF_MS);
}

export function isDbTimeoutError(err: unknown): boolean {
  if (err == null) return false;
  const code =
    typeof err === "object" && "code" in err
      ? String((err as { code: unknown }).code ?? "")
      : "";
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "57014" // query_canceled (statement_timeout)
  ) {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  return (
    /timeout/i.test(message) ||
    /timed out/i.test(message) ||
    /database temporarily unavailable/i.test(message) ||
    /terminat(?:ed|ing) due to connection timeout/i.test(message)
  );
}

function markDbUnavailable() {
  dbUnavailableUntil = Date.now() + getDbFailBackoffMs();
}

/**
 * Seconds for a 503 Retry-After header when the DB fail-fast path trips.
 * Uses ceil(remaining backoff) when a cooldown is active; otherwise the
 * full DB_FAIL_BACKOFF_MS window (when remaining-time info is missing).
 */
export function computeDbFailRetryAfterSec(
  now: number,
  unavailableUntil: number,
  backoffMs: number,
): number {
  const remaining = unavailableUntil - now;
  if (remaining > 0) return Math.max(1, Math.ceil(remaining / 1000));
  return Math.max(1, Math.ceil(backoffMs / 1000));
}

export function getDbFailRetryAfterSec(now: number = Date.now()): number {
  return computeDbFailRetryAfterSec(
    now,
    dbUnavailableUntil,
    getDbFailBackoffMs(),
  );
}

/** Build the 503 + Retry-After init used by routes on the DB fail-fast path. */
export function dbFailFastResponseInit(now: number = Date.now()): {
  status: 503;
  headers: { "Retry-After": string };
} {
  return {
    status: 503,
    headers: { "Retry-After": String(getDbFailRetryAfterSec(now)) },
  };
}

/** Record a timeout seen outside dbQuery (e.g. a Promise.race cap). */
export function noteDbTimeout(err: unknown) {
  if (isDbTimeoutError(err)) markDbUnavailable();
}

function assertDbAvailable() {
  if (Date.now() < dbUnavailableUntil) {
    throw new Error("database temporarily unavailable");
  }
}

/** Test-only: set or clear the fail-fast cooldown clock. */
export function setDbUnavailableUntilForTests(ts: number) {
  dbUnavailableUntil = ts;
}

/**
 * Resolve the Postgres URL from an explicit env map. Kept pure so the
 * precedence can be unit-tested without mutating process.env.
 *
 * AMC_DATABASE_URL is the opt-in preview override. Sa sets it only on Vercel
 * Preview and points it at the separate `amc-preview` database, so a PR
 * preview can never read or write the production DB. Production does not set
 * it, so this adds no new requirement there — the old chain still applies.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv): string | null {
  return (
    env.AMC_DATABASE_URL?.trim() ||
    env.POSTGRES_PRISMA_URL?.trim() ||
    env.POSTGRES_URL?.trim() ||
    env.DATABASE_URL?.trim() ||
    env.POSTGRES_URL_NON_POOLING?.trim() ||
    null
  );
}

export function getDatabaseUrl(): string | null {
  return resolveDatabaseUrl(process.env);
}

export function dbEnabled() {
  return Boolean(getDatabaseUrl());
}

export function getPool(): Pool {
  const url = getDatabaseUrl();
  if (!url) {
    throw new Error("No DATABASE_URL / POSTGRES_URL configured");
  }
  if (!pool) {
    const { connectionString, ssl } = buildPoolConfig(url);
    const connectTimeout = getDbConnectTimeoutMs();
    const queryTimeout = getDbQueryTimeoutMs();
    pool = new Pool({
      connectionString,
      ssl,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: connectTimeout,
      // Client-side cap on a single query. 8s tolerates cold cross-region
      // short CRUD statements and keeps a hung login from stalling.
      query_timeout: queryTimeout,
      // Server-side cap (ms) once the session is established.
      statement_timeout: queryTimeout,
    });
  }
  return pool;
}

let queryObserver: ((text: string) => void) | null = null;

/**
 * Test-only: observe the SQL TEXT of every dbQuery call (never the params,
 * so no learner data / secrets). Pass null to stop.
 */
export function setDbQueryObserverForTests(fn: ((text: string) => void) | null) {
  queryObserver = fn;
}

/**
 * P17-B4: transient connection blips (cold start, dropped idle socket) that are
 * safe to retry once. Statement cancellations (57014) and DNS/refused errors
 * are not retried, and writes are only retried when the connection never
 * delivered the statement (connection-level failure before a response).
 */
export function isTransientConnectionError(err: unknown): boolean {
  if (err == null) return false;
  const code =
    typeof err === "object" && "code" in err
      ? String((err as { code: unknown }).code ?? "")
      : "";
  if (code === "57014" || code === "ENOTFOUND" || code === "ECONNREFUSED") return false;
  if (code === "ECONNRESET" || code === "ETIMEDOUT" || code === "EPIPE") return true;
  const message = err instanceof Error ? err.message : String(err);
  return (
    /connection terminated/i.test(message) ||
    /timeout exceeded when trying to connect/i.test(message) ||
    /Connection terminated unexpectedly/i.test(message) ||
    /Client has encountered a connection error/i.test(message) ||
    /socket hang up/i.test(message) ||
    // pg client-side query_timeout ("Query read timeout")
    /query read timeout/i.test(message)
  );
}

async function discardPool() {
  const old = pool;
  pool = null;
  if (old) await old.end().catch(() => undefined);
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
) {
  queryObserver?.(text);
  assertDbAvailable();
  try {
    return await getPool().query<T>(text, params);
  } catch (err) {
    if (isTransientConnectionError(err)) {
      // One retry on a fresh pool: a cold-start blip should not become a 503.
      await discardPool();
      try {
        return await getPool().query<T>(text, params);
      } catch (retryErr) {
        if (isDbTimeoutError(retryErr)) markDbUnavailable();
        throw retryErr;
      }
    }
    if (isDbTimeoutError(err)) markDbUnavailable();
    throw err;
  }
}

export async function withDbClient<T>(fn: (c: PoolClient) => Promise<T>) {
  assertDbAvailable();
  let client: PoolClient;
  try {
    client = await connectWithRetry();
  } catch (err) {
    if (isDbTimeoutError(err)) markDbUnavailable();
    throw err;
  }
  let broken = false;
  try {
    return await fn(client);
  } catch (err) {
    broken = isTransientConnectionError(err);
    if (isDbTimeoutError(err)) markDbUnavailable();
    throw err;
  } finally {
    // Drop a connection that died mid-transaction instead of returning it.
    client.release(broken || undefined);
  }
}


/**
 * P17-B4 follow-up: acquire a client, retrying once on a fresh pool when the
 * pooler (Supavisor) or network dropped the connection. Only the connect is
 * retried; the caller's transaction body is never re-run, so writes cannot be
 * applied twice.
 */
async function connectWithRetry(): Promise<PoolClient> {
  try {
    return await getPool().connect();
  } catch (err) {
    if (!isTransientConnectionError(err)) throw err;
    await discardPool();
    return await getPool().connect();
  }
}

export function sessionStoreKind():
  | "supabase"
  | "vercel-blob"
  | "local-fs"
  | "tmp-fs"
  | "none" {
  if (dbEnabled()) return "supabase";
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) return "vercel-blob";
  if (process.env.VERCEL) return "tmp-fs";
  return "local-fs";
}

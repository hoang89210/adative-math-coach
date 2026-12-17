import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * Phase F (bug 10) regression: consumeRequestRateLimit used to read the
 * counter, compare, then increment in a separate statement. Concurrent
 * requests all read the old count and all passed. Now one conditional upsert
 * per bucket inside one transaction: exactly `max` requests pass, and a
 * refused request counts in no bucket.
 * Runs on a throwaway local Postgres; skipped when no server binaries exist.
 */

let pg: ScratchPg | null = null;
let raw: Client;
let rl: typeof import("./pin-rate-limit");
let dbClient: typeof import("./db/client");

before(async () => {
  pg = await startScratchPg();
  if (!pg) return;
  process.env.POSTGRES_URL = pg.url;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  raw = new Client({ connectionString: pg.url });
  await raw.connect();
  await raw.query(fs.readFileSync(path.join(process.cwd(), "supabase/migrations/002_amc_rate_limits.sql"), "utf8"));
  rl = await import("./pin-rate-limit");
  dbClient = await import("./db/client");
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

async function countOf(key: string): Promise<number> {
  const r = await raw.query(`select fail_count from amc_rate_limits where rate_key = $1`, [key]);
  return r.rows[0] ? Number(r.rows[0].fail_count) : 0;
}

describe("consumeRequestRateLimit with a DB", () => {
  test("20 concurrent requests against max 5: exactly 5 pass", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const key = "test:concurrent:a";
    const results = await Promise.all(
      Array.from({ length: 20 }, () => rl.consumeRequestRateLimit([{ key, max: 5 }])),
    );
    assert.equal(results.filter((r) => !r.limited).length, 5, "more requests passed than the limit");
    assert.equal(await countOf(key), 5);
    const limited = results.find((r) => r.limited);
    assert.ok(limited && limited.retryAfterSec > 0);
  });

  test("a request refused by one bucket is counted in none", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const full = "test:buckets:full";
    const other = "test:buckets:other";
    for (let i = 0; i < 2; i++) assert.equal((await rl.consumeRequestRateLimit([{ key: full, max: 2 }])).limited, false);
    const r = await rl.consumeRequestRateLimit([
      { key: other, max: 10 },
      { key: full, max: 2 },
    ]);
    assert.equal(r.limited, true);
    assert.equal(await countOf(other), 0, "refused request was counted in the other bucket");
    assert.equal(await countOf(full), 2);
  });

  test("an expired window starts again at 1", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const key = "test:expired";
    await raw.query(
      `insert into amc_rate_limits (rate_key, window_started_at, fail_count, updated_at)
       values ($1, now() - interval '1 hour', 99, now())`,
      [key],
    );
    assert.equal((await rl.consumeRequestRateLimit([{ key, max: 3 }])).limited, false);
    assert.equal(await countOf(key), 1);
  });
});

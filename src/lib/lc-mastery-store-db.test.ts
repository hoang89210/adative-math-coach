import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * Phase D regression: a slow evidence write must never be reported as failed
 * and still commit afterwards. The old client-side 2s Promise.race gave up
 * while Postgres kept running the upsert (server cap 2.5s): the route
 * answered 503, the client retried, and the evidence was counted twice.
 * Rule: if recordLcEvidence rejects, the row is unchanged.
 * Runs on a throwaway local Postgres; skipped when no server binaries exist.
 */

let pg: ScratchPg | null = null;
let raw: Client;
let store: typeof import("./lc-mastery-store");
let dbClient: typeof import("./db/client");

const ID = "40000000-0000-4000-8000-000000000001";

async function alphaOf(lc: string): Promise<number | null> {
  const r = await raw.query(`select alpha from amc_lc_mastery where learner_id = $1::uuid and lc_id = $2`, [ID, lc]);
  return r.rows[0] ? Number(r.rows[0].alpha) : null;
}

before(async () => {
  pg = await startScratchPg();
  if (!pg) return;
  process.env.POSTGRES_URL = pg.url;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  raw = new Client({ connectionString: pg.url });
  await raw.connect();
  await raw.query(fs.readFileSync(path.join(process.cwd(), "supabase/migrations/003_amc_lc_mastery.sql"), "utf8"));
  store = await import("./lc-mastery-store");
  dbClient = await import("./db/client");
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

describe("lc-mastery evidence write under a slow DB", () => {
  test("a write reported as failed does not commit later", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    store.resetLcMasteryMemoryForTests();
    assert.equal(await store.recordLcEvidence(ID, [{ lcId: "lcSlow", dAlpha: 1, dBeta: 0 }]), "db");
    assert.equal(await alphaOf("lcSlow"), 2);

    // another session holds the row, as a slow / contended DB would
    await raw.query("begin");
    await raw.query(`select 1 from amc_lc_mastery where learner_id = $1::uuid and lc_id = 'lcSlow' for update`, [ID]);

    const outcome = store.recordLcEvidence(ID, [{ lcId: "lcSlow", dAlpha: 1, dBeta: 0 }]).then(
      () => "ok" as const,
      () => "failed" as const,
    );
    // release the row after the old 2s client cap but before the 2.5s server cap
    await new Promise((r) => setTimeout(r, 2_200));
    await raw.query("rollback");
    const result = await outcome;
    await new Promise((r) => setTimeout(r, 800)); // let any orphaned statement finish

    const alpha = await alphaOf("lcSlow");
    if (result === "failed") {
      assert.equal(alpha, 2, "evidence reported as failed was committed anyway (double count on retry)");
    } else {
      assert.equal(alpha, 3);
    }
  });
});

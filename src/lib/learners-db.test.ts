import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";
import type { GradeResult } from "./types/quiz";

/**
 * Learner profiles with a DB (two serverless instances). A per-instance
 * memory copy must never be read back or written over the DB row: that lost
 * sessions / mastery written by another instance. Concurrent merges for the
 * same learner must all survive.
 * "Other instance" = a raw pg connection writing the same row.
 * Runs on a throwaway local Postgres; skipped when no server binaries exist.
 */

let pg: ScratchPg | null = null;
let raw: Client;
let learners: typeof import("./learners");
let dbClient: typeof import("./db/client");

function result(componentId: string, correct: number, total: number): GradeResult {
  const row = { componentId, description: componentId, correct, total, mastered: correct === total };
  return {
    grade: "4",
    score: correct,
    total,
    percent: Math.round((correct / total) * 100),
    byComponent: [row],
    weakComponents: row.mastered ? [] : [row],
    strongComponents: row.mastered ? [row] : [],
  } as GradeResult;
}

async function rowOf(id: string) {
  const r = await raw.query(
    `select session_ids, component_mastery, current_grade from amc_learners where id = $1::uuid`,
    [id],
  );
  return r.rows[0] as {
    session_ids: string[];
    component_mastery: Record<string, { attempts: number; correct: number }>;
    current_grade: string | null;
  };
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
  await raw.query(
    fs.readFileSync(path.join(process.cwd(), "supabase/migrations/001_amc_sessions_learners.sql"), "utf8"),
  );
  learners = await import("./learners");
  dbClient = await import("./db/client");
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

const S = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("learner profiles with a DB (two serverless instances)", () => {
  test("a merge on this instance keeps a session another instance wrote", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const { profile } = await learners.createLearner({ pin: "1234", grade: "4" });

    // instance B records a diagnostic for the same learner
    await raw.query(
      `update amc_learners
          set session_ids = $2::jsonb,
              component_mastery = $3::jsonb
        where id = $1::uuid`,
      [
        profile.id,
        JSON.stringify([S(1)]),
        JSON.stringify({ lcB: { status: "emerging", correct: 1, attempts: 2, lastAt: new Date().toISOString(), lastGrade: "4" } }),
      ],
    );

    // instance A (this process, holding an older copy) records another one
    await learners.mergeDiagnosticIntoLearner({
      learnerId: profile.id,
      sessionId: S(2),
      grade: "4",
      result: result("lcA", 2, 2),
    });

    const row = await rowOf(profile.id);
    assert.deepEqual([...row.session_ids].sort(), [S(1), S(2)]);
    assert.ok(row.component_mastery.lcB, "mastery written by instance B was lost");
    assert.ok(row.component_mastery.lcA);
  });

  test("loadLearnerById reflects a change made by another instance", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const { profile } = await learners.createLearner({ pin: "1234", grade: "4" });
    assert.equal((await learners.loadLearnerById(profile.id))?.currentGrade, "4");
    await raw.query(`update amc_learners set current_grade = '6' where id = $1::uuid`, [profile.id]);
    assert.equal((await learners.loadLearnerById(profile.id))?.currentGrade, "6");
  });

  test("a merge waits for another instance's in-flight write instead of overwriting it", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const { profile } = await learners.createLearner({ pin: "1234", grade: "4" });

    // instance B is mid-transaction: it has written a session but not committed yet
    await raw.query("begin");
    await raw.query(
      `update amc_learners set session_ids = session_ids || $2::jsonb where id = $1::uuid`,
      [profile.id, JSON.stringify([S(99)])],
    );

    // instance A starts its merge while B still holds the row
    const merging = learners.mergeDiagnosticIntoLearner({
      learnerId: profile.id,
      sessionId: S(98),
      grade: "4",
      result: result("lcD", 1, 1),
    });
    await new Promise((r) => setTimeout(r, 400));
    await raw.query("commit");
    await merging;

    const row = await rowOf(profile.id);
    assert.deepEqual([...row.session_ids].sort(), [S(98), S(99)]);
  });

  test("concurrent merges for one learner all survive", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const { profile } = await learners.createLearner({ pin: "1234", grade: "4" });
    await Promise.all(
      [11, 12, 13, 14, 15].map((n) =>
        learners.mergeDiagnosticIntoLearner({
          learnerId: profile.id,
          sessionId: S(n),
          grade: "4",
          result: result("lcC", 1, 2),
        }),
      ),
    );
    const row = await rowOf(profile.id);
    assert.equal(row.session_ids.length, 5);
    assert.equal(row.component_mastery.lcC.attempts, 10);
    assert.equal(row.component_mastery.lcC.correct, 5);
  });

  test("bug 9: a public code collision retries with a new code (no 500)", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const first = await learners.createLearner({ pin: "1234" });
    const codes = [first.profile.publicCode, first.profile.publicCode, "MATH-F9F9F9"];
    learners.setPublicCodeGeneratorForTests(() => codes.shift() ?? "MATH-E0E0E0");
    try {
      const second = await learners.createLearner({ pin: "5678" });
      assert.equal(second.profile.publicCode, "MATH-F9F9F9");
      assert.notEqual(second.profile.id, first.profile.id);
      assert.equal((await learners.verifyLearnerPin("MATH-F9F9F9", "5678"))?.id, second.profile.id);
      // the existing learner is untouched
      assert.equal((await learners.verifyLearnerPin(first.profile.publicCode, "1234"))?.id, first.profile.id);
    } finally {
      learners.setPublicCodeGeneratorForTests(null);
    }
  });
});

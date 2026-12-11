import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * BUG-1 regression (QA release/batch-dec04): with a DB configured, a serverless
 * instance must never answer from a per-instance session cache, and writing
 * one artifact must never clobber another written by a different instance.
 * "Other instance" = a raw pg connection writing the same row.
 *
 * Runs on a throwaway local Postgres; skipped when no server binaries exist.
 */

let pg: ScratchPg | null = null;
let raw: Client;
let mastery: typeof import("./mastery");
let dbClient: typeof import("./db/client");

const Q = (id: string) => ({
  description: "skill",
  questions: [
    {
      id,
      question: "1+1?",
      type: "short_answer" as const,
      correct_answer: "2",
      target_component_id: "c1",
      explanation: "",
    },
  ],
});

const sheet = {
  title: "sheet",
  skillSummary: "s",
  keyIdea: "k",
  workedExample: { problem: "p", solution: "s" },
  commonMistakes: [],
  tryOnYourOwnTips: [],
  encouragement: "",
};

function record(id: string) {
  return {
    id,
    createdAt: new Date().toISOString(),
    grade: "5",
    result: {
      grade: "5",
      score: 1,
      total: 2,
      percent: 50,
      byComponent: [],
      weakComponents: [],
      strongComponents: [],
    },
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
    fs.readFileSync(
      path.join(process.cwd(), "supabase/migrations/001_amc_sessions_learners.sql"),
      "utf8",
    ),
  );
  mastery = await import("./mastery");
  dbClient = await import("./db/client");
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

const SID1 = "10000000-0000-4000-8000-000000000001";
const SID2 = "10000000-0000-4000-8000-000000000002";
const SID3 = "10000000-0000-4000-8000-000000000003";

describe("session store with a DB (two serverless instances)", () => {
  test("a quiz written by another instance is visible (no stale per-instance cache)", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    await mastery.saveMastery(record(SID1));
    // instance B warms its view of the session BEFORE the quiz exists
    assert.equal((await mastery.loadMastery(SID1))?.artifacts?.quizzes, undefined);
    assert.equal(await mastery.getCachedQuiz(SID1, "c1"), null);

    // instance A (another process) generates + stores the quiz
    await raw.query(
      `update amc_sessions set artifacts = jsonb_build_object('quizzes', jsonb_build_object('c1', $2::jsonb)) where id = $1::uuid`,
      [SID1, JSON.stringify(Q("p1"))],
    );

    // practice/record on instance B must now find the quiz (was: 400 "no quiz")
    const q = await mastery.getCachedQuiz(SID1, "c1");
    assert.equal(q?.questions[0].id, "p1");
    assert.equal((await mastery.loadMastery(SID1))?.artifacts?.quizzes?.c1.questions[0].id, "p1");
  });

  test("writing one artifact does not clobber one written by another instance", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    await mastery.saveMastery(record(SID2));
    await mastery.loadMastery(SID2); // instance B holds a (now stale) copy

    // instance A stores a study sheet
    await raw.query(
      `update amc_sessions set artifacts = jsonb_build_object('studySheets', jsonb_build_object('c1', $2::jsonb)) where id = $1::uuid`,
      [SID2, JSON.stringify(sheet)],
    );
    // instance B now stores a quiz (old code rewrote the whole artifacts column)
    await mastery.cacheQuiz(SID2, "c1", Q("p1"));

    const after = await mastery.loadMastery(SID2);
    assert.equal(after?.artifacts?.studySheets?.c1.title, "sheet", "study sheet survived");
    assert.equal(after?.artifacts?.quizzes?.c1.questions[0].id, "p1", "quiz stored");
  });

  test("concurrent artifact writes on the same session all survive", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    await mastery.saveMastery(record(SID3));
    await Promise.all([
      mastery.cacheQuiz(SID3, "c1", Q("a")),
      mastery.cacheQuiz(SID3, "c2", Q("b")),
      mastery.cacheStudySheet(SID3, "c1", sheet),
      mastery.cacheStudySheet(SID3, "c2", { ...sheet, title: "two" }),
      mastery.cacheCfu(SID3, "c1", { componentId: "c1", focus: "f", rigor: "mixed", items: [] }),
    ]);
    const a = (await mastery.loadMastery(SID3))?.artifacts;
    assert.deepEqual(Object.keys(a?.quizzes ?? {}).sort(), ["c1", "c2"]);
    assert.deepEqual(Object.keys(a?.studySheets ?? {}).sort(), ["c1", "c2"]);
    assert.ok(a?.cfus?.c1);
  });

  test("updating the roadmap keeps artifacts; re-saving keeps newer artifacts", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    await mastery.cacheQuiz(SID3, "c9", Q("z"));
    await mastery.updateMasteryRoadmap(SID3, { summary: "new", priorities: [] });
    const r = await mastery.loadMastery(SID3);
    assert.equal(r?.roadmap?.summary, "new");
    assert.ok(r?.artifacts?.quizzes?.c9, "quiz kept after roadmap update");
    // a stale full-record save must not wipe artifacts either
    await mastery.saveMastery({ ...record(SID3), artifacts: {} });
    assert.ok((await mastery.loadMastery(SID3))?.artifacts?.quizzes?.c9);
  });

  test("artifact write for an unknown session fails loudly", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    await assert.rejects(
      mastery.cacheQuiz("10000000-0000-4000-8000-0000000000ff", "c1", Q("x")),
      /Session not found/,
    );
  });
});

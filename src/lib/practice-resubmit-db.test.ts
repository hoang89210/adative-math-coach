import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * Phase E (bug 4) regression: practice/record reveals the answer key after the
 * first submission, so only the FIRST submission of a given quiz may write LC
 * evidence. Re-submitting (sequentially or concurrently) is still graded but
 * must not add evidence again. A newly generated quiz counts again.
 * Runs on a throwaway local Postgres; skipped when no server binaries exist.
 */

type Handler = (req: NextRequestT) => Promise<Response>;
let pg: ScratchPg | null = null;
let raw: Client;
let NextRequest: typeof NextRequestT;
let record: { POST: Handler };
let mastery: typeof import("./mastery");
let token: typeof import("./learner-token");
let dbClient: typeof import("./db/client");
let lc: string;

const LEARNER = "50000000-0000-4000-8000-000000000001";

before(async () => {
  pg = await startScratchPg();
  if (!pg) return;
  process.env.POSTGRES_URL = pg.url;
  process.env.AMC_LEARNER_TOKEN_SECRET = "test-secret-practice-resubmit";
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  raw = new Client({ connectionString: pg.url });
  await raw.connect();
  for (const f of ["001_amc_sessions_learners.sql", "002_amc_rate_limits.sql", "003_amc_lc_mastery.sql"]) {
    await raw.query(fs.readFileSync(path.join(process.cwd(), "supabase/migrations", f), "utf8"));
  }
  NextRequest = (await import("next/server")).NextRequest;
  record = await import("../app/api/practice/record/route");
  mastery = await import("./mastery");
  token = await import("./learner-token");
  dbClient = await import("./db/client");
  const { getStandardIndex } = await import("./data/learning-components");
  lc = getStandardIndex().components.keys().next().value as string;
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

let ipSeq = 0;
const post = (body: unknown) =>
  new NextRequest("http://localhost/api/practice/record", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": `198.51.100.${++ipSeq}` },
  });

/** alpha + beta - 2 = number of evidence units recorded for (learner, lc). */
async function evidenceUnits(learnerId: string): Promise<number> {
  const r = await raw.query(
    `select alpha + beta - 2 as n from amc_lc_mastery where learner_id = $1::uuid and lc_id = $2`,
    [learnerId, lc],
  );
  return r.rows[0] ? Number(r.rows[0].n) : 0;
}

async function newSessionWithQuiz(sessionId: string, tag: string) {
  await mastery.saveMastery({
    id: sessionId,
    createdAt: new Date().toISOString(),
    grade: "4",
    learnerId: undefined,
    result: { grade: "4", score: 0, total: 0, percent: 0, byComponent: [], weakComponents: [], strongComponents: [] } as never,
  });
  await mastery.cacheQuiz(sessionId, lc, {
    description: "skill",
    questions: [
      { id: "p1", question: `3+3? ${tag}`, type: "short_answer", correct_answer: "6", target_component_id: lc, explanation: "" },
      { id: "p2", question: `2+2? ${tag}`, type: "short_answer", correct_answer: "4", target_component_id: lc, explanation: "" },
    ],
  });
}

const submit = (sessionId: string, learnerId: string, answers: Array<[string, string]>) =>
  record.POST(
    post({
      sessionId,
      componentId: lc,
      learnerId,
      learnerToken: token.issueLearnerToken(learnerId),
      answers: answers.map(([questionId, answer]) => ({ questionId, answer })),
    }),
  );

describe("practice/record: evidence only on the first submission of a quiz", () => {
  test("re-submitting after seeing the key is graded but adds no evidence", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const sid = "51000000-0000-4000-8000-000000000001";
    const learner = LEARNER;
    await newSessionWithQuiz(sid, "a");

    const first = await submit(sid, learner, [["p1", "5"], ["p2", "3"]]);
    assert.equal(first.status, 200);
    const b1 = (await first.json()) as { recorded: boolean; correct: number };
    assert.equal(b1.recorded, true);
    assert.equal(b1.correct, 0);
    assert.equal(await evidenceUnits(learner), 2);

    // learner now knows the key and re-submits the right answers
    const second = await submit(sid, learner, [["p1", "6"], ["p2", "4"]]);
    assert.equal(second.status, 200);
    const b2 = (await second.json()) as { recorded: boolean; correct: number; alreadyRecorded?: boolean };
    assert.equal(b2.correct, 2, "still graded");
    assert.equal(b2.recorded, false, "second submission must not record evidence");
    assert.equal(b2.alreadyRecorded, true);
    assert.equal(await evidenceUnits(learner), 2, "evidence farmed by re-submitting");
  });

  test("concurrent submissions of the same quiz record evidence once", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const sid = "51000000-0000-4000-8000-000000000002";
    const learner = "50000000-0000-4000-8000-000000000002";
    await newSessionWithQuiz(sid, "b");
    const results = await Promise.all(
      Array.from({ length: 5 }, () => submit(sid, learner, [["p1", "6"], ["p2", "4"]])),
    );
    const bodies = (await Promise.all(results.map((r) => r.json()))) as Array<{ recorded: boolean }>;
    assert.equal(bodies.filter((b) => b.recorded).length, 1);
    assert.equal(await evidenceUnits(learner), 2);
  });

  test("a newly generated quiz for the same skill counts again", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const sid = "51000000-0000-4000-8000-000000000003";
    const learner = "50000000-0000-4000-8000-000000000003";
    await newSessionWithQuiz(sid, "c");
    assert.equal(((await (await submit(sid, learner, [["p1", "6"]])).json()) as { recorded: boolean }).recorded, true);
    // practice/generate replaces the cached quiz with new questions
    await mastery.cacheQuiz(sid, lc, {
      description: "skill",
      questions: [
        { id: "p1", question: "7+1?", type: "short_answer", correct_answer: "8", target_component_id: lc, explanation: "" },
      ],
    });
    assert.equal(((await (await submit(sid, learner, [["p1", "8"]])).json()) as { recorded: boolean }).recorded, true);
    assert.equal(await evidenceUnits(learner), 2);
  });
});

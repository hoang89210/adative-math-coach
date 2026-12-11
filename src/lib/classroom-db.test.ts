import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "pg";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * QA non-blocking items: the roster must surface a database outage (503
 * path) instead of swallowing it, and assigning practice must reject a
 * componentId that is not in the catalog. Runs on a throwaway Postgres.
 */

let pg: ScratchPg | null = null;
let raw: Client;
let classroom: typeof import("./classroom");
let dbClient: typeof import("./db/client");
let teacherCode = "";
let classId = "";
let realComponentId = "";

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
    fs.readFileSync(path.join(process.cwd(), "supabase/migrations/004_amc_classes.sql"), "utf8"),
  );
  classroom = await import("./classroom");
  dbClient = await import("./db/client");
  const { getStandardIndex } = await import("./data/learning-components");
  realComponentId = [...getStandardIndex().components.keys()][0];
  const made = await classroom.createClass({ name: "QA class", gradeBand: "3-5" });
  teacherCode = made.teacherCode;
  classId = made.classId;
});

after(async () => {
  if (!pg) return;
  await raw.end();
  await dbClient.getPool().end();
  pg.stop();
});

describe("classroom (scratch Postgres)", () => {
  test("assign rejects an unknown componentId and accepts a catalog one", async (t) => {
    if (!pg) return t.skip("no local postgres");
    await assert.rejects(
      classroom.assignPractice({
        teacherCode,
        componentId: "not-a-real-component",
        skill: "Whatever",
      }),
      /Unknown skill/,
    );
    const { rows: before } = await raw.query("select count(*)::int as n from amc_class_assignments");
    assert.equal(before[0].n, 0);
    const ok = await classroom.assignPractice({
      teacherCode,
      componentId: realComponentId,
      skill: "Real skill",
    });
    assert.ok(ok?.id);
    const { rows } = await raw.query("select count(*)::int as n from amc_class_assignments");
    assert.equal(rows[0].n, 1);
  });

  test("roster surfaces a DB outage instead of returning an empty roster", async (t) => {
    if (!pg) return t.skip("no local postgres");
    await raw.query(
      `insert into amc_class_learners (class_id, learner_id, public_code)
       values ($1::uuid, '20000000-0000-4000-8000-000000000001', 'MATH-000001')`,
      [classId],
    );
    // healthy: unreadable member data (no learners table here) is skipped
    const roster = await classroom.rosterForTeacher(teacherCode);
    assert.equal(roster?.students.length, 1);
    assert.equal(roster?.students[0].publicCode, "MATH-000001");

    // outage while reading a member: must throw (route maps it to 503)
    dbClient.setDbQueryObserverForTests((text) => {
      if (/amc_learners|amc_lc_mastery/.test(text)) {
        throw Object.assign(new Error("connection terminated"), { code: "ECONNRESET" });
      }
    });
    try {
      // the ORIGINAL outage error comes out of the member step (not a later
      // cooldown error from the assignments query)
      await assert.rejects(classroom.rosterForTeacher(teacherCode), /connection terminated/);
    } finally {
      dbClient.setDbQueryObserverForTests(null);
    }
  });
});

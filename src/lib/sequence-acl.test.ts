import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const DIR = "supabase/migrations";
const sql = readFileSync(`${DIR}/013_amc_revoke_sequences.sql`, "utf8");
const SEQUENCES = [
  "amc_time_events_id_seq",
  "amc_question_attempts_id_seq",
  "amc_question_reports_id_seq",
];
const body = sql.replace(/^\s*--.*$/gm, "");

describe("migration 013 (sequence ACL)", () => {
  it("SQ-A1: lists exactly the three sequences from 010/011", () => {
    for (const s of SEQUENCES) assert.match(body, new RegExp(`'${s}'`));
    const listed = [...body.matchAll(/'(amc_[a-z_]+_id_seq)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(listed)].sort(), [...SEQUENCES].sort());
  });

  it("SQ-A2: revokes anon/authenticated and grants usage, select only to amc_app", () => {
    assert.match(body, /revoke all on sequence %I from anon/i);
    assert.match(body, /revoke all on sequence %I from authenticated/i);
    assert.match(body, /grant usage, select on sequence %I to amc_app/i);
    assert.doesNotMatch(body, /grant[^;]*to\s+(anon|authenticated)/i);
    for (const role of ["amc_app", "anon", "authenticated"]) {
      assert.match(body, new RegExp(`pg_roles where rolname = '${role}'`));
    }
  });

  it("SQ-A3: touches only amc_* sequences, no DROP/DELETE/table DDL", () => {
    assert.doesNotMatch(body, /\bdrop\b|\bdelete\b|\btruncate\b/i);
    assert.doesNotMatch(body, /alter\s+table|create\s+table/i);
    assert.doesNotMatch(body, /\b(drill|monitor)\b/i);
    for (const m of body.matchAll(/(?:on sequence\s+)(\S+)/gi)) {
      assert.ok(m[1] === "%I" || m[1].startsWith("amc_"), m[1]);
    }
  });

  it("SQ-A4: the three sequences really come from bigserial tables in 010/011", () => {
    const src = ["010_amc_time_logging.sql", "011_amc_question_bank.sql"]
      .map((f) => readFileSync(DIR + "/" + f, "utf8"))
      .join("\n");
    for (const seq of SEQUENCES) {
      const table = seq.replace(/_id_seq$/, "");
      assert.match(src, new RegExp("create table if not exists " + table + " \\("));
      assert.match(src, new RegExp("grant usage, select on sequence " + seq + " to amc_app", "i"));
    }
  });
});

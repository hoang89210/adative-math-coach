import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const DIR = "supabase/migrations";
const sql011 = readFileSync(`${DIR}/011_amc_question_bank.sql`, "utf8").replace(/^\s*--.*$/gm, "");
const sql012 = readFileSync(`${DIR}/012_amc_learner_goals.sql`, "utf8").replace(/^\s*--.*$/gm, "");
const sql014 = readFileSync(`${DIR}/014_amc_parent_pin.sql`, "utf8").replace(/^\s*--.*$/gm, "");

describe("migrations 011, 012, 014 (parent PIN, unique index, sequence ACL)", () => {
  it("M14-1: 012_amc_learner_goals.sql stays untouched (no parent_pin_hash)", () => {
    assert.doesNotMatch(sql012, /parent_pin_hash/i);
  });

  it("M14-2: 011 uses CREATE UNIQUE INDEX IF NOT EXISTS instead of inline expression UNIQUE", () => {
    assert.doesNotMatch(sql011, /unique\s*\(\s*item_id\s*,\s*\(\s*coalesce/i);
    assert.match(
      sql011,
      /create unique index if not exists amc_question_reports_item_actor_uidx\s+on amc_question_reports \(item_id, coalesce\(learner_id, session_id\)\)/i,
    );
  });

  it("M14-3: 014 adds parent_pin_hash via ALTER TABLE ... ADD COLUMN IF NOT EXISTS and creates report unique index idempotently", () => {
    assert.match(sql014, /alter table if exists amc_learner_goals\s+add column if not exists parent_pin_hash text null/i);
    assert.match(
      sql014,
      /create unique index if not exists amc_question_reports_item_actor_uidx\s+on amc_question_reports \(item_id, coalesce\(learner_id, session_id\)\)/i,
    );
  });

  it("M14-4: 014 revokes anon/authenticated and grants only to amc_app on table and sequences", () => {
    assert.match(sql014, /grant select, insert, update on amc_learner_goals to amc_app/i);
    assert.match(sql014, /revoke all on amc_learner_goals from anon/i);
    assert.match(sql014, /revoke all on amc_learner_goals from authenticated/i);
    for (const seq of ["amc_events_id_seq", "amc_scaffold_attempts_id_seq"]) {
      assert.match(sql014, new RegExp(`'${seq}'`));
    }
    assert.match(sql014, /grant usage, select on sequence %I to amc_app/i);
    assert.match(sql014, /revoke all on sequence %I from anon/i);
    assert.match(sql014, /revoke all on sequence %I from authenticated/i);
    assert.doesNotMatch(sql014, /grant[^;]*to\s+(anon|authenticated)/i);
  });

  it("M14-5: 014 has no DROP/DELETE/TRUNCATE and never touches drill or monitor", () => {
    assert.doesNotMatch(sql014, /\bdrop\b|\bdelete\b|\btruncate\b/i);
    assert.doesNotMatch(sql014, /\b(drill|monitor)\b/i);
  });
});

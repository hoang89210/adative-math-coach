import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync("supabase/migrations/012_amc_learner_goals.sql", "utf8");

describe("migration 012 (learner goals)", () => {
  it("is idempotent, grants only amc_app, and does not delete", () => {
    assert.match(sql, /create table if not exists amc_learner_goals/);
    assert.match(sql, /grant select, insert, update on amc_learner_goals to amc_app/);
    assert.doesNotMatch(sql, /grant\s+delete/i);
    assert.match(sql, /revoke all on amc_learner_goals from anon/i);
    assert.match(sql, /revoke all on amc_learner_goals from authenticated/i);
    assert.match(sql, /created_by/);
    assert.match(sql, /target_kind/);
    assert.doesNotMatch(sql, /\bdrop\b/i);
  });
});

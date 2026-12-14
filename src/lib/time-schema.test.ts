import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync("supabase/migrations/010_amc_time_logging.sql", "utf8");
const TABLES = ["amc_time_events", "amc_learner_pace", "amc_pace_population"];

describe("migration 010 (time logging)", () => {
  it("TM-S1: creates every table idempotently", () => {
    for (const t of TABLES) {
      assert.match(sql, new RegExp(`create table if not exists ${t}\\s*\\(`));
    }
  });

  it("TM-S2: grants the right privileges only to amc_app", () => {
    assert.match(sql, /grant select, insert on amc_time_events to amc_app/i);
    assert.match(sql, /grant usage, select on sequence amc_time_events_id_seq to amc_app/i);
    assert.match(sql, /grant select, insert, update on amc_learner_pace to amc_app/i);
    assert.match(sql, /grant select, insert, update on amc_pace_population to amc_app/i);
    assert.doesNotMatch(sql, /grant\s+delete/i);
    assert.doesNotMatch(sql, /grant[^\n]*to\s+(anon|authenticated)/i);
  });

  it("TM-S3: revokes anon/authenticated on every new table", () => {
    for (const t of TABLES) {
      assert.match(sql, new RegExp(`revoke all on ${t} from anon`, "i"));
      assert.match(sql, new RegExp(`revoke all on ${t} from authenticated`, "i"));
    }
  });

  it("TM-S4: touches only amc_* objects, no DDL on anything else", () => {
    assert.doesNotMatch(sql, /\bdrop\b/i);
    assert.doesNotMatch(sql, /alter\s+table/i);
    const creates = [...sql.matchAll(/(?:create table|create index)[^\n;]*/gi)].map((m) => m[0]);
    assert.ok(creates.length > 0);
    for (const line of creates) {
      assert.match(line, /amc_[a-z_]+/);
    }
  });

  it("TM-S5: no runtime DDL helper is referenced by the store", () => {
    const store = readFileSync("src/lib/time-store.ts", "utf8");
    assert.doesNotMatch(store, /create\s+table/i);
    assert.doesNotMatch(store, /\bdelete\s+from\b/i);
    assert.match(store, /to_regclass\('amc_time_events'\)/);
  });
});

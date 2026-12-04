import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  CLASSROOM_TABLES,
  ClassroomSchemaError,
  verifyClassroomSchema,
} from "./classroom-schema";

const rowsFor = (state: Record<string, { present: boolean; usable: boolean }>) => async () => ({
  rows: Object.entries(state).map(([name, v]) => ({ name, ...v })),
});

const allOk = Object.fromEntries(
  CLASSROOM_TABLES.map((t) => [t, { present: true, usable: true }]),
);

describe("classroom schema check (no runtime DDL)", () => {
  test("passes when all tables exist and are usable", async () => {
    await verifyClassroomSchema(rowsFor(allOk));
  });

  test("missing tables -> ClassroomSchemaError naming them and the migrations", async () => {
    await assert.rejects(
      verifyClassroomSchema(
        rowsFor({ ...allOk, amc_class_assignments: { present: false, usable: false } }),
      ),
      (err: unknown) => {
        assert.ok(err instanceof ClassroomSchemaError);
        assert.deepEqual(err.missing, ["amc_class_assignments"]);
        assert.match(err.message, /amc_class_assignments/);
        assert.match(err.message, /004_amc_classes/);
        assert.match(err.message, /005_amc_classes_grants/);
        return true;
      },
    );
  });

  test("tables present but not granted -> ClassroomSchemaError (noAccess)", async () => {
    await assert.rejects(
      verifyClassroomSchema(rowsFor({ ...allOk, amc_classes: { present: true, usable: false } })),
      (err: unknown) => {
        assert.ok(err instanceof ClassroomSchemaError);
        assert.deepEqual(err.noAccess, ["amc_classes"]);
        assert.deepEqual(err.missing, []);
        return true;
      },
    );
  });

  test("empty result is treated as all missing", async () => {
    await assert.rejects(
      verifyClassroomSchema(async () => ({ rows: [] })),
      (err: unknown) => err instanceof ClassroomSchemaError && err.missing.length === 3,
    );
  });

  test("the check is read-only SQL", async () => {
    let seen = "";
    await verifyClassroomSchema(async (sql) => {
      seen = sql;
      return rowsFor(allOk)();
    });
    assert.doesNotMatch(seen.replace(/'[^']*'/g, ""), /\b(create|alter|drop|insert|update|delete|grant)\b/i);
  });
});

describe("classroom runtime + migration 005 hygiene", () => {
  test("classroom.ts issues no DDL at runtime", () => {
    const src = readFileSync("src/lib/classroom.ts", "utf8");
    assert.doesNotMatch(src, /create\s+table/i);
    assert.doesNotMatch(src, /\balter\s+table/i);
    assert.match(src, /verifyClassroomSchema/);
  });

  test("005 grants amc_app on every 004 table; only create/grant, amc_* only", () => {
    const sql = readFileSync("supabase/migrations/005_amc_classes_grants.sql", "utf8");
    const code = sql
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    for (const t of CLASSROOM_TABLES) {
      assert.match(code, new RegExp(`grant [^;]*on table ${t} to amc_app`, "i"));
    }
    assert.match(code, /pg_roles where rolname = 'amc_app'/);
    assert.doesNotMatch(code, /\bdrop\b/i);
    assert.doesNotMatch(code, /\bdelete\s+from\b/i);
    assert.doesNotMatch(code, /\btruncate\b/i);
    assert.doesNotMatch(code, /\b(drill|monitor)\b/i);
    // every table mentioned in 005 must exist in 004
    const created = readFileSync("supabase/migrations/004_amc_classes.sql", "utf8");
    for (const m of code.matchAll(/on table (\w+)/gi)) {
      assert.match(created, new RegExp(`create table if not exists ${m[1]}\\b`));
    }
  });
});

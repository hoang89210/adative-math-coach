import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { qbankMode, parseQbankMode } from "./qbank-flags";
import {
  memoryQbankStore,
  qbank,
  resetQbankStoreForTests,
  setQbankStoreForTests,
} from "./qbank-store";
import { validateQuestion } from "./qbank-validate";
import type { RawQbankItem } from "./qbank-types";

const LC = "3e8126aa-6241-5782-9e20-7fa694a61e5a";

function item(overrides: Partial<RawQbankItem> = {}) {
  const raw: RawQbankItem = {
    kind: "mcq",
    lcId: LC,
    grade: "5",
    question: "What is the value of the expression three plus four?",
    options: ["5", "7", "9", "12"],
    answer: "7",
    explanation: "Adding three and four gives seven, so option B is correct.",
    difficultyEst: 3,
    ...overrides,
  };
  const result = validateQuestion(raw, { id: "123e4567-e89b-42d3-a456-426614174000" });
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("fixture invalid");
  return result.value;
}

describe("Q1 flags", () => {
  it("QB-F1: default is off and invalid values are ignored", () => {
    const prevMode = process.env.QBANK_MODE;
    const prevEnv = process.env.VERCEL_ENV;
    try {
      delete process.env.QBANK_MODE;
      delete process.env.VERCEL_ENV;
      assert.equal(qbankMode(), "off");
      process.env.QBANK_MODE = "banana";
      assert.equal(qbankMode(), "off");
      process.env.QBANK_MODE = "fill";
      assert.equal(qbankMode(), "fill");
      assert.equal(parseQbankMode(" ON "), "on");
      assert.equal(parseQbankMode(null), null);
    } finally {
      if (prevMode === undefined) delete process.env.QBANK_MODE;
      else process.env.QBANK_MODE = prevMode;
      if (prevEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevEnv;
    }
  });

  it("QB-F2: x-qbank works on preview but never in production", () => {
    const prevMode = process.env.QBANK_MODE;
    const prevEnv = process.env.VERCEL_ENV;
    const headers = (v: string) => ({ get: (n: string) => (n === "x-qbank" ? v : null) });
    try {
      process.env.QBANK_MODE = "off";
      process.env.VERCEL_ENV = "preview";
      assert.equal(qbankMode(headers("on")), "on");
      process.env.VERCEL_ENV = "production";
      assert.equal(qbankMode(headers("on")), "off");
      process.env.VERCEL_ENV = "preview";
      assert.equal(qbankMode(headers("nonsense")), "off");
    } finally {
      if (prevMode === undefined) delete process.env.QBANK_MODE;
      else process.env.QBANK_MODE = prevMode;
      if (prevEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevEnv;
    }
  });
});

describe("Q1 store contract (memory)", () => {
  it("QB-S1: insert is idempotent by content hash and counts statuses", async () => {
    resetQbankStoreForTests();
    setQbankStoreForTests(memoryQbankStore);
    const one = item();
    assert.equal(await qbank.insert(one, "verified"), true);
    assert.equal(await qbank.insert(one, "verified"), false);
    assert.deepEqual(await qbank.countsByStatus(), { candidate: 0, verified: 1, retired: 0 });
    assert.deepEqual(await qbank.findByHashes([one.contentHash]), new Set([one.contentHash]));
    assert.deepEqual(await qbank.recentQuestionsForLc(LC), [one.question]);
    resetQbankStoreForTests();
  });
});

describe("migration 011", () => {
  const sql = readFileSync("supabase/migrations/011_amc_question_bank.sql", "utf8");
  const tables = [
    "amc_question_bank",
    "amc_question_bank_stats",
    "amc_question_attempts",
    "amc_question_reports",
  ];

  it("QB-M1: creates all four tables idempotently", () => {
    for (const t of tables) {
      assert.match(sql, new RegExp(`create table if not exists ${t} \\(`));
    }
  });

  it("QB-M2: grants only to amc_app, never DELETE or anon/authenticated", () => {
    assert.doesNotMatch(sql, /grant\s+delete/i);
    assert.doesNotMatch(sql, /grant[^\n]*to\s+(anon|authenticated)/i);
    assert.match(sql, /grant select, insert, update on amc_question_bank to amc_app/);
    assert.match(sql, /grant select, insert on amc_question_attempts to amc_app/);
    for (const t of tables) {
      assert.match(sql, new RegExp(`revoke all on ${t} from anon`, "i"));
      assert.match(sql, new RegExp(`revoke all on ${t} from authenticated`, "i"));
    }
  });

  it("QB-M3: no runtime DDL / DML on objects outside amc_*", () => {
    assert.doesNotMatch(sql, /\bdrop\b/i);
    assert.doesNotMatch(sql, /alter\s+table/i);
    const statements = [...sql.matchAll(/(?:create table|create index)[^\n;]*/gi)].map((m) => m[0]);
    assert.ok(statements.length > 0);
    for (const s of statements) assert.match(s, /amc_[a-z_]+/);
  });

  it("QB-M4: store uses only SELECT/INSERT/UPDATE on amc_* and no runtime DDL", () => {
    const store = readFileSync("src/lib/qbank-store.ts", "utf8");
    assert.doesNotMatch(store, /create\s+table/i);
    assert.doesNotMatch(store, /\bdelete\s+from\b/i);
    assert.match(store, /to_regclass\('amc_question_bank'\)/);
  });
});

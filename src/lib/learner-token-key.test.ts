import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, beforeEach, describe, test } from "node:test";

/**
 * Phase F (bug 12) regression: without AMC_LEARNER_TOKEN_SECRET and without
 * a DB, every serverless instance signed learner tokens with its own random
 * key, so a token issued on one instance failed on the next ("sign in again"
 * at random). With a Blob store the shared BLOB_READ_WRITE_TOKEN is the
 * fallback secret; only a bare local run keeps a per-process key, and
 * /api/health says so. "Another instance" = keys reset in this process.
 */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "AMC_LEARNER_TOKEN_SECRET"]) {
  delete process.env[v];
}
const ID = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
let tok: typeof import("./learner-token");

before(async () => {
  tok = await import("./learner-token");
});
beforeEach(() => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.AMC_LEARNER_TOKEN_SECRET;
  tok.resetLearnerTokenKeyForTests();
});

// /api/health GET needs a live request scope (next `connection()`), so the
// value it reports is tested at its source, plus a check that health uses it.
const learnerTokenKeyOf = async () => tok.learnerTokenKeySource();

describe("learner token signing key without AMC_LEARNER_TOKEN_SECRET", () => {
  test("Blob mode: a token from one instance verifies on another", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_shared_store_token";
    const issued = tok.issueLearnerToken(ID);
    tok.resetLearnerTokenKeyForTests(); // cold start of another instance
    assert.equal(tok.verifyLearnerToken(ID, issued).ok, true, "token rejected on another instance");
    assert.equal(await learnerTokenKeyOf(), "blob");
  });

  test("the explicit secret still wins and a different secret rejects", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_shared_store_token";
    process.env.AMC_LEARNER_TOKEN_SECRET = "explicit-secret";
    const issued = tok.issueLearnerToken(ID);
    assert.equal(await learnerTokenKeyOf(), "secret");
    process.env.AMC_LEARNER_TOKEN_SECRET = "another-secret";
    assert.equal(tok.verifyLearnerToken(ID, issued).ok, false);
  });

  test("nothing configured: per-process key, reported by /api/health", async () => {
    const issued = tok.issueLearnerToken(ID);
    assert.equal(tok.verifyLearnerToken(ID, issued).ok, true);
    assert.equal(await learnerTokenKeyOf(), "ephemeral");
    assert.match(String(tok.learnerTokenKeyWarning()), /AMC_LEARNER_TOKEN_SECRET/, "no hint how to fix it");
    const src = readFileSync("src/app/api/health/route.ts", "utf8");
    assert.match(src, /learnerTokenKey: learnerTokenKeySource\(\)/);
    assert.match(src, /learnerTokenKeyWarning\(\)/);
  });

  test("Blob mode: a diagnostic answer key sealed on one instance opens on another", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_shared_store_token";
    const ak = await import("./answer-key");
    const questions = [
      { id: "q1", question: "1+1?", type: "short_answer", correct_answer: "2", target_component_id: "c1", explanation: "" },
    ];
    ak.resetAnswerKeyForTests();
    const sealed = ak.sealAnswerKey("4", questions as never);
    ak.resetAnswerKeyForTests(); // another instance
    assert.equal(ak.openAnswerKey(sealed).ok, true, "answer key rejected on another instance");
  });

  test("configured key: no warning", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_shared_store_token";
    assert.equal(tok.learnerTokenKeyWarning(), null);
  });
});

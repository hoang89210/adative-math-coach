import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evidenceWriteFailedResponse } from "./practice-evidence";

describe("practice record: evidence write failure is never silent", () => {
  test("DB timeout/unavailable -> 503 + Retry-After + recorded:false + score kept", async () => {
    const res = evidenceWriteFailedResponse(new Error("database temporarily unavailable"), {
      correct: 2,
      total: 3,
    });
    assert.equal(res.status, 503);
    assert.ok(Number(res.headers.get("Retry-After")) >= 1);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.recorded, false);
    assert.equal(body.correct, 2);
    assert.equal(body.total, 3);
    assert.match(String(body.error), /unavailable|retry/i);
  });

  test("ECONNREFUSED code -> 503", async () => {
    const res = evidenceWriteFailedResponse(Object.assign(new Error("x"), { code: "ECONNREFUSED" }), {
      correct: 0,
      total: 1,
    });
    assert.equal(res.status, 503);
  });

  test("other errors -> 500 with generic message (no leak), recorded:false", async () => {
    const res = evidenceWriteFailedResponse(
      new Error('permission denied for table amc_lc_mastery postgres://u:p@h/db'),
      { correct: 1, total: 1 },
    );
    assert.equal(res.status, 500);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.recorded, false);
    assert.doesNotMatch(JSON.stringify(body), /postgres:|permission denied|amc_lc_mastery/);
  });
});

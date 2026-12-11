import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HttpError } from "./api-errors";

/** M7: lab evaluators without a key fail loudly (401), never a fake pass / 0-of-0. */
test("grade-level and math-alignment lab evaluators throw 401 without a key", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.LLM_API_KEY;
  const { evaluateGradeLevelLab } = await import("./lab/grade-level");
  const { evaluateMathAlignmentLab } = await import("./lab/math-alignment");
  for (const run of [
    () => evaluateGradeLevelLab({ text: "Add the fractions.", target_grade: "6" }),
    () => evaluateMathAlignmentLab({ question: "1/2+1/3", statement_code: "6.NS.A.1" }),
  ]) {
    await assert.rejects(run, (e: unknown) => e instanceof HttpError && e.status === 401);
  }
});

/** M1: a supplemented jurisdiction is shown to the learner, not silent. */
test("test page shows a banner when the jurisdiction was supplemented", () => {
  const src = readFileSync("src/app/test/page.tsx", "utf8");
  assert.match(src, /jurisdictionSupplemented/);
  assert.match(src, /data-testid="jurisdiction-supplemented"/);
});

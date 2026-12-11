import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** B-2: per-test UI state must reset when the stored test/result changes (router cache reuse). */
test("B-2: /test resets index, answers, submitting and error when diagnosticTest changes", () => {
  const src = readFileSync("src/app/test/page.tsx", "utf8");
  assert.match(src, /if \(seenTestKey !== testKey\)/);
  const at = src.indexOf("if (seenTestKey !== testKey)");
  const block = src.slice(at, at + 260);
  for (const call of ["setAnswers({})", "setIndex(0)", "setSubmitting(false)", "setError(null)"]) {
    assert.ok(block.includes(call), call);
  }
});

test("B-2: /results resets panel and quiz state when the stored result changes", () => {
  const src = readFileSync("src/app/results/page.tsx", "utf8");
  assert.match(src, /if \(seenResultsKey !== resultsKey\)/);
  const at = src.indexOf("if (seenResultsKey !== resultsKey)");
  const block = src.slice(at, at + 500);
  for (const call of ["setPanel(null)", "setQuizAnswers({})", "setQuizChecked(false)", "setCfuInterp(null)"]) {
    assert.ok(block.includes(call), call);
  }
});

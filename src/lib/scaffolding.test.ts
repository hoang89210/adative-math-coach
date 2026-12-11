import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { orderSteps, withScaffoldSteps } from "./scaffolding.ts";
import type { ScaffoldStep, StudySheet } from "./types/quiz.ts";

const sheet = (steps?: ScaffoldStep[]): StudySheet => ({
  title: "t",
  skillSummary: "s",
  keyIdea: "k",
  workedExample: { problem: "A pizza is cut into 8 equal parts. 3 are eaten.", solution: "5/8 of the pizza is left." },
  commonMistakes: [],
  tryOnYourOwnTips: [],
  encouragement: "e",
  ...(steps ? { steps } : {}),
});
const step = (n: number, over: Partial<ScaffoldStep> = {}): ScaffoldStep => ({
  stepId: n,
  instruction: "do it",
  hint: "think",
  expected: "5/8",
  delaySeconds: 45,
  source: "model",
  ...over,
});

describe("withScaffoldSteps (N2: no heuristic answer keys)", () => {
  it("a sheet without model steps gets NO steps (no first-number guess)", () => {
    assert.equal(withScaffoldSteps(sheet()).steps, undefined);
  });
  it("legacy fallback-sourced steps are dropped", () => {
    assert.equal(withScaffoldSteps(sheet([step(1, { source: "fallback" }), step(2, { source: "fallback" })])).steps, undefined);
  });
  it("a hint that contains the answer drops the steps", () => {
    assert.equal(withScaffoldSteps(sheet([step(1), step(2, { hint: "it is 5/8" })])).steps, undefined);
  });
  it("a stray number from the problem as the key drops the steps", () => {
    assert.equal(withScaffoldSteps(sheet([step(1, { expected: "8" }), step(2)])).steps, undefined);
  });
  it("valid model steps are kept untouched", () => {
    const s = sheet([step(1, { expected: "5/8" }), step(2, { expected: "5/8" })]);
    assert.deepEqual(withScaffoldSteps(s).steps, s.steps);
  });
});

describe("orderSteps", () => {
  it("puts a hinted step ahead of a clean correct step", () => {
    const steps = [step(1, { expected: "1" }), step(2, { expected: "2" })];
    const ordered = orderSteps(steps, [
      { stepId: 1, result: "correct", usedHint: false },
      { stepId: 2, result: "correct", usedHint: true },
    ]);
    assert.equal(ordered[0]?.stepId, 2);
    assert.equal(ordered[1]?.stepId, 1);
  });
});

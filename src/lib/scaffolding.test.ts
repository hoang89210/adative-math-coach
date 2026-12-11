import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fallbackScaffoldSteps, orderSteps } from "./scaffolding.ts";

describe("fallbackScaffoldSteps", () => {
  it("builds two steps and keeps the hint from being the answer", () => {
    const steps = fallbackScaffoldSteps({
      workedExample: {
        problem: "A pizza is cut into 8 equal parts. 3 are eaten.",
        solution: "5/8 of the pizza is left.",
      },
    });
    assert.equal(steps.length, 2);
    assert.equal(steps[0]?.delaySeconds, 45);
    assert.equal(steps[1]?.expected, "5/8");
    assert.equal(steps[1]?.hint.includes("5/8"), false);
    assert.equal(steps[0]?.source, "fallback");
  });
});

describe("orderSteps", () => {
  it("puts a hinted step ahead of a clean correct step", () => {
    const steps = [
      { stepId: 1, instruction: "a", hint: "h", expected: "1", delaySeconds: 45, source: "fallback" as const },
      { stepId: 2, instruction: "b", hint: "h", expected: "2", delaySeconds: 45, source: "fallback" as const },
    ];
    const ordered = orderSteps(steps, [
      { stepId: 1, result: "correct", usedHint: false },
      { stepId: 2, result: "correct", usedHint: true },
    ]);
    assert.equal(ordered[0]?.stepId, 2);
    assert.equal(ordered[1]?.stepId, 1);
  });
});

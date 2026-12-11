import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gradeScaffoldAnswer, takeModelSteps, withScaffoldSteps } from "./scaffolding.ts";
import { SCAFFOLD_GRADE_CASES } from "./test-cases/scaffold-grading.ts";

describe("model steps that copy a stray number", () => {
  it("discards a factoring step whose expected answer is 5", () => {
    const steps = takeModelSteps("Factor the expression x² + 5x + 6.", "(x+2)(x+3)", [
      {
        instruction: "Write the first number you see.",
        hint: "Look at the middle term.",
        expected: "5",
      },
      {
        instruction: "Write the factored form.",
        hint: "Use two factors.",
        expected: "(x+2)(x+3)",
      },
    ]);
    assert.equal(steps, undefined);
  });
});

describe("scaffold grading regressions", () => {
  for (const item of SCAFFOLD_GRADE_CASES) {
    it(`${item.id}: ${item.title}`, () => {
      const sheet = {
        title: item.title,
        skillSummary: item.problem,
        keyIdea: item.solution,
        workedExample: { problem: item.problem, solution: item.solution },
        commonMistakes: [],
        tryOnYourOwnTips: [],
        encouragement: "",
      };
      // The key is the worked solution itself (never a stray number from the problem).
      assert.equal(gradeScaffoldAnswer(item.solution, item.given, item.solution), item.mustAccept);
      if (item.mustNotExpect) {
        // Steps whose key is the stray token are discarded, not repaired by a guess.
        const bad = withScaffoldSteps({
          ...sheet,
          steps: [1, 2].map((n) => ({
            stepId: n,
            instruction: "first quantity",
            hint: "look",
            expected: item.mustNotExpect as string,
            delaySeconds: 45,
            source: "model" as const,
          })),
        });
        assert.equal(bad.steps, undefined);
      }
    });
  }
});

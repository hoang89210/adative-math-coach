import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fallbackScaffoldSteps, gradeScaffoldAnswer, takeModelSteps, withScaffoldSteps } from "./scaffolding.ts";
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
      const steps = fallbackScaffoldSteps(sheet);
      if (item.mustNotExpect) {
        assert.notEqual(steps[0]?.expected, item.mustNotExpect);
      }
      const graded = gradeScaffoldAnswer(steps[0]?.expected ?? "", item.given, item.solution);
      assert.equal(graded, item.mustAccept);

      const cached = withScaffoldSteps({
        ...sheet,
        steps: [
          {
            stepId: 1,
            instruction: `From the problem, write the first quantity you are given: ${item.problem}`,
            hint: "Name only the first move. Do not copy the whole worked solution.",
            expected: "5",
            delaySeconds: 45,
            source: "fallback",
          },
          {
            stepId: 2,
            instruction: "Do the first move only, then write that result.",
            hint: "Name only the first move. Do not copy the whole worked solution.",
            expected: "2",
            delaySeconds: 45,
            source: "fallback",
          },
        ],
      });
      if (item.mustAccept) {
        assert.equal(
          gradeScaffoldAnswer(cached.steps?.[0]?.expected ?? "", item.given, item.solution),
          true,
        );
      }
    });
  }
});

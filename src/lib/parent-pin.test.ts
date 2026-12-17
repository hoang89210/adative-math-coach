import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashParentPin, isParentPin, parentPinMatches } from "./parent-pin.ts";
import { partialSheetFromScaffold } from "./qbank-serve.ts";
import { publicGoal } from "./goal-store.ts";

describe("parent PIN and short study sheet", () => {
  it("locks a goal without returning the pin hash", () => {
    const hash = hashParentPin("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c", "1234");
    assert.equal(isParentPin("1234"), true);
    assert.equal(isParentPin("12"), false);
    assert.equal(parentPinMatches("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c", "1234", hash), true);
    assert.equal(parentPinMatches("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c", "9999", hash), false);
    const shown = publicGoal({
      learnerId: "9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c",
      targetKind: "standard",
      targetId: "std",
      targetCode: "8.EE.B.5",
      targetLabel: "slope",
      jurisdiction: "Multi-State",
      deadline: "2026-12-30",
      createdBy: "parent",
      parentPinHash: hash,
    });
    assert.equal(shown?.lockedByParent, true);
    assert.equal(JSON.stringify(shown).includes(hash), false);
  });

  it("builds a short sheet only when the scaffold has a worked example and two steps", () => {
    assert.equal(partialSheetFromScaffold("Slope", { question: "q", body: {} }), null);
    const sheet = partialSheetFromScaffold("Slope", {
      question: "q",
      body: {
        workedExample: { problem: "x + 5 = 11", solution: "x = 6" },
        steps: [
          { stepId: 1, instruction: "Subtract", hint: "both sides", expected: "6", delaySeconds: 45, source: "model" },
          { stepId: 2, instruction: "State it", hint: "write x", expected: "x = 6", delaySeconds: 45, source: "model" },
        ],
      },
    });
    assert.equal(sheet?.partial, true);
    assert.equal(sheet?.keyIdea, "");
    assert.equal(sheet?.workedExample.problem, "x + 5 = 11");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hashParentPin,
  isParentPin,
  issueParentSetupToken,
  parentPinConfigured,
  parentPinMatches,
  verifyParentSetupToken,
} from "./parent-pin.ts";
import { partialSheetFromScaffold } from "./qbank-serve.ts";
import { publicGoal } from "./goal-store.ts";

describe("parent PIN and short study sheet", () => {
  it("fails closed when no server secret is configured (no hardcoded pepper)", () => {
    const prevPepper = process.env.AMC_PARENT_PIN_PEPPER;
    const prevToken = process.env.AMC_LEARNER_TOKEN_SECRET;
    delete process.env.AMC_PARENT_PIN_PEPPER;
    delete process.env.AMC_LEARNER_TOKEN_SECRET;
    try {
      assert.equal(parentPinConfigured(), false);
      assert.throws(() => hashParentPin("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c", "1234"));
      assert.equal(parentPinMatches("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c", "1234", "abc"), false);
      assert.equal(issueParentSetupToken("9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c"), null);
    } finally {
      if (prevPepper !== undefined) process.env.AMC_PARENT_PIN_PEPPER = prevPepper;
      if (prevToken !== undefined) process.env.AMC_LEARNER_TOKEN_SECRET = prevToken;
    }
  });

  it("locks a goal without returning the pin hash and verifies parentSetupToken", () => {
    const prev = process.env.AMC_LEARNER_TOKEN_SECRET;
    process.env.AMC_LEARNER_TOKEN_SECRET = "test-parent-pin-secret-value-0123456789";
    try {
      const learnerId = "9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c";
      const hash = hashParentPin(learnerId, "1234");
      assert.equal(isParentPin("1234"), true);
      assert.equal(isParentPin("12"), false);
      assert.equal(parentPinMatches(learnerId, "1234", hash), true);
      assert.equal(parentPinMatches(learnerId, "9999", hash), false);

      const setupTok = issueParentSetupToken(learnerId);
      assert.ok(setupTok);
      assert.equal(verifyParentSetupToken(learnerId, setupTok), true);
      assert.equal(verifyParentSetupToken("11111111-1111-4111-8111-111111111111", setupTok), false);
      assert.equal(verifyParentSetupToken(learnerId, "bad-token"), false);

      const shown = publicGoal({
        learnerId,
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
    } finally {
      if (prev === undefined) delete process.env.AMC_LEARNER_TOKEN_SECRET;
      else process.env.AMC_LEARNER_TOKEN_SECRET = prev;
    }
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

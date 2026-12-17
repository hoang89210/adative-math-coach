import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reSolvePassed, retireReason, selectBankItems, seededShuffle } from "./qbank-select.ts";
import type { VerifiedBankRow } from "./qbank-store.ts";

function row(id: string, lcId: string): VerifiedBankRow {
  return {
    id,
    lcId,
    kind: "mcq",
    question: `Question for ${id} that is long enough to serve.`,
    options: ["5", "7", "9", "12"],
    answer: "7",
    explanation: "Seven is the keyed option for this item.",
    difficultyEst: 2,
  };
}

describe("Q2-Q4 bank rules", () => {
  it("re-solve passes only an exact confident match", () => {
    assert.equal(reSolvePassed(1, { chosenIndex: 1, otherCorrect: [], confident: true }), true);
    assert.equal(reSolvePassed(1, { chosenIndex: 0, otherCorrect: [], confident: true }), false);
    assert.equal(reSolvePassed(1, { chosenIndex: 1, otherCorrect: [2], confident: true }), false);
    assert.equal(reSolvePassed(1, { chosenIndex: 1, otherCorrect: [], confident: false }), false);
  });

  it("selects one item per LC, skips seen ids, and shuffles stably", () => {
    const pool = [row("a", "lc1"), row("b", "lc2"), row("c", "lc1")];
    const picked = selectBankItems({ pool, lcIds: ["lc1", "lc2"], count: 2, seed: "s", seen: ["a"] });
    assert.deepEqual(picked.map((p) => p.id), ["c", "b"]);
    assert.equal(picked[0].publicId, "q1");
    assert.equal(picked[0].options[0].startsWith("A) "), true);
    assert.deepEqual(seededShuffle(["5", "7", "9"], "s"), seededShuffle(["5", "7", "9"], "s"));
  });

  it("retires on the documented edges and not one below them", () => {
    assert.equal(retireReason({ answered: 9, correct: 0, strongAnswered: 8, strongCorrect: 1, reports: 0, topWrongShare: 0 }), null);
    assert.equal(retireReason({ answered: 10, correct: 1, strongAnswered: 8, strongCorrect: 1, reports: 0, topWrongShare: 0 }), "suspect_key");
    assert.equal(retireReason({ answered: 30, correct: 2, strongAnswered: 0, strongCorrect: 0, reports: 0, topWrongShare: 0 }), "too_hard_or_wrong");
    assert.equal(retireReason({ answered: 50, correct: 50, strongAnswered: 0, strongCorrect: 0, reports: 0, topWrongShare: 0 }), "no_information");
    assert.equal(retireReason({ answered: 3, correct: 1, strongAnswered: 0, strongCorrect: 0, reports: 2, topWrongShare: 0 }), "reported");
  });
});

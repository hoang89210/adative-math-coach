import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { chosenOptionIndex, computeDifficultyP, computeTopWrongShare } from "./qbank-stats.ts";
import { retireReason } from "./qbank-select.ts";

describe("Q4 stats, difficulty_p, and auto-retire wiring", () => {
  it("computeDifficultyP returns null below 10 answers and empirical p-value at >= 10", () => {
    assert.equal(computeDifficultyP(9, 5), null);
    assert.equal(computeDifficultyP(10, 7), 0.7);
    assert.equal(computeDifficultyP(25, 25), 1);
    assert.equal(computeDifficultyP(20, 0), 0);
  });

  it("computeTopWrongShare measures dominant distractor share and triggers suspect_key retire", () => {
    const share = computeTopWrongShare({ "0": 12, "1": 4, "2": 2, "3": 2 }, 20, 4, 1);
    assert.equal(share, 0.6);
    const highShare = computeTopWrongShare({ "0": 13, "1": 3, "2": 2, "3": 2 }, 20, 3, 1);
    assert.ok(highShare > 0.6);
    assert.equal(
      retireReason({
        answered: 20,
        correct: 3,
        strongAnswered: 4,
        strongCorrect: 2,
        reports: 0,
        topWrongShare: highShare,
      }),
      "suspect_key",
    );
  });

  it("chosenOptionIndex resolves full option text and letter answers", () => {
    const opts = ["A) 5", "B) 7", "C) 9", "D) 12"];
    assert.equal(chosenOptionIndex(opts, "B) 7"), 1);
    assert.equal(chosenOptionIndex(opts, "c"), 2);
    assert.equal(chosenOptionIndex(opts, "unknown"), null);
  });

  it("diagnostic/grade, practice/generate, and practice/record wire bankId & recordBankAttempts", () => {
    const diagGrade = readFileSync("src/app/api/diagnostic/grade/route.ts", "utf8");
    const pracGen = readFileSync("src/app/api/practice/generate/route.ts", "utf8");
    const pracRec = readFileSync("src/app/api/practice/record/route.ts", "utf8");
    assert.match(diagGrade, /recordBankAttempts/);
    assert.match(pracGen, /bankId:\s*served\.bankIds\[q\.id\]/);
    assert.match(pracRec, /recordBankAttempts/);
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  mcqAnswerIndex,
  normalizeMcqAnswer,
  reSolvePassed,
  selectBankItems,
  shortAnswerReSolvePassed,
} from "./qbank-select.ts";
import { gradeAnswer } from "./answer-match.ts";
import { ingestQuestions, toRawQuestion } from "./qbank-serve.ts";
import { memoryQbankStore, resetQbankStoreForTests, setQbankStoreForTests } from "./qbank-store.ts";
import { currentLlmSource, withLlmRequestKey } from "./llm.ts";
import { getStandardIndex } from "./data/learning-components.ts";
import type { VerifiedBankRow } from "./qbank-store.ts";

describe("PR #17 audit fixes: Items 2, 3, 4", () => {
  it("Item 2: short-answer solver gate verifies equivalent answers and rejects mismatches/low confidence", () => {
    assert.equal(shortAnswerReSolvePassed("6", { answer: "x = 6", confident: true }), true);
    assert.equal(shortAnswerReSolvePassed("1/2", { answer: "0.5", confident: true }), true);
    assert.equal(shortAnswerReSolvePassed("6", { answer: "7", confident: true }), false);
    assert.equal(shortAnswerReSolvePassed("6", { answer: "6", confident: false }), false);
    assert.equal(shortAnswerReSolvePassed("6", { chosenIndex: 0, confident: true }), false);
  });

  it("Item 2: ingestQuestions stores verified short-answer only when solver matches, skips mismatch, keeps candidate on null", async () => {
    resetQbankStoreForTests();
    setQbankStoreForTests(memoryQbankStore);
    try {
    const realLcId = [...getStandardIndex().components.keys()][0];
    assert.ok(realLcId, "catalog must have at least one LC");
    const base = {
      kind: "short" as const,
      lcId: realLcId,
      grade: "8",
      explanation: "Subtract 5 from both sides to isolate the variable x.",
      origin: "diagnostic" as const,
      genSource: "byok" as const,
    };
    const okQ = "A rectangle has length 6 cm and perimeter 24 cm. What is its width in cm?";
    const badQ = "Maya buys three notebooks for 7 dollars each. How many dollars does she spend in total?";
    const nullQ = "A train travels 120 miles in 3 hours at a constant speed. What is its speed in miles per hour?";

    await ingestQuestions(
      [
        toRawQuestion({ ...base, question: okQ, answer: "6" }),
        toRawQuestion({ ...base, question: badQ, answer: "21" }),
        toRawQuestion({ ...base, question: nullQ, answer: "40" }),
      ],
      [
        { answer: "x = 6", confident: true },
        { answer: "99", confident: true },
        null,
      ],
    );

    const verified = await memoryQbankStore.listVerified([realLcId], 50);
    assert.equal(verified.some((r) => r.question === okQ), true);
    assert.equal(verified.some((r) => r.question === badQ), false);
    assert.equal(verified.some((r) => r.question === nullQ), false);
    const recent = await memoryQbankStore.recentQuestionsForLc(realLcId, 50);
    assert.equal(recent.includes(badQ), false);
    assert.equal(recent.includes(nullQ), true);
    } finally {
      resetQbankStoreForTests();
    }
  });

  it("Item 3: normalizes letter-format MCQ answers (A-D, case-insensitive) before shuffling so grading stays aligned", () => {
    const options = ["A) 5", "B) 7", "C) 9", "D) 12"];
    assert.equal(normalizeMcqAnswer("B", options), "7");
    assert.equal(normalizeMcqAnswer("b)", options), "7");
    assert.equal(normalizeMcqAnswer("c.", options), "9");
    assert.equal(normalizeMcqAnswer("D) 12", options), "12");
    assert.equal(mcqAnswerIndex("b", options), 1);
    assert.equal(reSolvePassed(mcqAnswerIndex("B", options), { chosenIndex: 1, otherCorrect: [], confident: true }), true);

    const pool: VerifiedBankRow[] = [
      {
        id: "letter-row-1",
        lcId: "lc-letter",
        kind: "mcq",
        question: "What is 3 + 4 in this letter-keyed item?",
        options,
        answer: "B",
        explanation: "3 + 4 = 7.",
        difficultyEst: 2,
      },
    ];
    for (const seed of ["s1", "s2", "s3", "s4", "s5"]) {
      const [picked] = selectBankItems({ pool, lcIds: ["lc-letter"], count: 1, seed });
      const rightOpt = picked.options.find((o) => o.endsWith(") 7"));
      const wrongOpt = picked.options.find((o) => !o.endsWith(") 7"));
      assert.ok(rightOpt && wrongOpt);
      assert.equal(picked.answer, rightOpt);
      assert.equal(
        gradeAnswer({ options: picked.options, correct_answer: picked.answer }, rightOpt),
        true,
      );
      assert.equal(
        gradeAnswer({ options: picked.options, correct_answer: picked.answer }, "7"),
        true,
      );
      assert.equal(
        gradeAnswer({ options: picked.options, correct_answer: picked.answer }, wrongOpt),
        false,
      );
    }
  });

  it("Item 4: currentLlmSource returns byok for x-openai-api-key requests", async () => {
    const req = new Request("http://localhost/api/diagnostic/generate", {
      method: "POST",
      headers: { "x-openai-api-key": "sk-test-byok-key-1234567890abcdef" },
    });
    const source = await withLlmRequestKey(req, async () => currentLlmSource());
    assert.equal(source, "byok");
  });

  it("Item 4: diagnostic & practice routes use currentLlmSource() and practice skips ingest when skill comes from client", () => {
    const diag = readFileSync("src/app/api/diagnostic/generate/route.ts", "utf8");
    const prac = readFileSync("src/app/api/practice/generate/route.ts", "utf8");
    assert.match(diag, /genSource:\s*currentLlmSource\(\)/);
    assert.doesNotMatch(diag, /genSource:\s*"server"/);
    assert.match(prac, /genSource:\s*currentLlmSource\(\)/);
    assert.doesNotMatch(prac, /genSource:\s*"server"/);
    assert.match(prac, /if\s*\(qmode\s*!==\s*"off"\s*&&\s*!skillFromClient\)/);
  });
});

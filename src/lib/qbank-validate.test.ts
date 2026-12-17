import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contentHash,
  hasBannedString,
  isNearDuplicate,
  QBANK_BANNED_STRINGS,
  trigramSimilarity,
} from "./qbank-fingerprint";
import { validateQuestion } from "./qbank-validate";
import type { RawQbankItem } from "./qbank-types";

const LC = "3e8126aa-6241-5782-9e20-7fa694a61e5a";
const ID = "123e4567-e89b-42d3-a456-426614174000";

function goodMcq(overrides: Partial<RawQbankItem> = {}): RawQbankItem {
  return {
    kind: "mcq",
    lcId: LC,
    grade: "5",
    question: "What is the value of the expression three plus four?",
    options: ["A) 5", "B) 7", "C) 9", "D) 12"],
    answer: "7",
    explanation: "Adding three and four gives seven, so option B is correct.",
    difficultyEst: 3,
    genSource: "server",
    origin: "diagnostic",
    ...overrides,
  };
}

function reasons(raw: RawQbankItem, existing: string[] = []): string[] {
  const r = validateQuestion(raw, { id: ID, existing });
  assert.equal(r.ok, false);
  return r.reasons;
}

describe("Q1 deterministic gate", () => {
  it("QB-V1: accepts well-formed MCQ, short and scaffold items", () => {
    const mcq = validateQuestion(goodMcq(), { id: ID });
    assert.equal(mcq.ok, true);
    if (mcq.ok) {
      assert.equal(mcq.value.id, ID);
      assert.deepEqual(mcq.value.options, ["5", "7", "9", "12"]);
      assert.match(mcq.value.contentHash, /^[0-9a-f]{64}$/);
    }

    const short = validateQuestion(
      {
        kind: "short",
        lcId: LC,
        grade: "5",
        question: "Compute the sum of eight and nine and write only the number.",
        answer: "17",
        explanation: "Eight plus nine equals seventeen, so the answer is 17.",
        difficultyEst: 2,
      },
      { id: ID },
    );
    assert.equal(short.ok, true);

    const scaffold = validateQuestion(
      {
        kind: "scaffold",
        lcId: LC,
        grade: "5",
        question: "Work through this worked example step by step.",
        answer: "7",
        explanation: "The worked example reaches seven after two steps.",
        difficultyEst: 3,
        body: {
          workedExample: { problem: "x + 5 = 11", solution: "x = 6" },
          steps: [
            { instruction: "Subtract five from both sides", hint: "Isolate x", expected: "6" },
            { instruction: "State the solution", hint: "Write x equals", expected: "x = 6" },
          ],
        },
      },
      { id: ID },
    );
    assert.equal(scaffold.ok, true);
  });

  it("QB-V2: rejects at least 40 bad fixtures with the right reason", () => {
    const cases: Array<[string, RawQbankItem, string]> = [
      ["short question", goodMcq({ question: "Too short" }), "question_length"],
      ["long question", goodMcq({ question: "x".repeat(601) }), "question_length"],
      ["empty explanation", goodMcq({ explanation: "" }), "explanation"],
      ["short explanation", goodMcq({ explanation: "Because." }), "explanation"],
      ["explanation is answer", goodMcq({ explanation: "7", answer: "7" }), "explanation"],
      ["banned in explanation", goodMcq({ explanation: "See explanation for the full working." }), "banned_string"],
      ["answer not in options", goodMcq({ answer: "99" }), "answer_not_in_options"],
      ["two options", goodMcq({ options: ["A) 7", "B) 9"] }), "mcq_option_count"],
      ["five options", goodMcq({ options: ["1", "2", "3", "4", "5"] }), "mcq_option_count"],
      ["long option", goodMcq({ options: ["5", "7", "9", "x".repeat(121)] }), "option_length"],
      ["duplicate option", goodMcq({ options: ["7", "7", "9", "12"] }), "duplicate_option"],
      ["numeric duplicate", goodMcq({ options: ["1/2", "0.5", "9", "12"], answer: "0.5" }), "duplicate_option"],
      ["duplicate after prefix strip", goodMcq({ options: ["A) 7", "B) 7", "C) 9"] }), "duplicate_option"],
      ["all of the above", goodMcq({ options: ["All of the above", "7", "9"] }), "bad_option"],
      ["none of the above", goodMcq({ options: ["None of the above", "7", "9"] }), "bad_option"],
      ["choice 1", goodMcq({ options: ["Choice 1", "7", "9"] }), "bad_option"],
      ["short with word answer", { kind: "short", lcId: LC, grade: "5", question: "Explain your reasoning carefully here.", answer: "seven", explanation: "A long enough explanation for this item.", difficultyEst: 2 }, "short_not_numeric"],
      ["unknown lc", goodMcq({ lcId: "not-a-real-lc" }), "lc_id"],
      ["unknown secondary lc", goodMcq({ lcIds: ["not-a-real-lc"] }), "lc_ids"],
      ["difficulty zero", goodMcq({ difficultyEst: 0 }), "difficulty"],
      ["difficulty six", goodMcq({ difficultyEst: 6 }), "difficulty"],
      ["three standards", goodMcq({ standardCodes: ["a", "b", "c"] }), "standard_codes"],
      ["empty grade", goodMcq({ grade: "" }), "grade"],
      ["bad kind", goodMcq({ kind: "essay" as RawQbankItem["kind"] }), "kind"],
      ["near duplicate", goodMcq(), "near_duplicate"],
      ...QBANK_BANNED_STRINGS.map(
        (s): [string, RawQbankItem, string] => [
          `banned ${s}`,
          goodMcq({ question: `What is the value of ${s} in this arithmetic problem?` }),
          "banned_string",
        ],
      ),
      ["scaffold without steps", { kind: "scaffold", lcId: LC, grade: "5", question: "Work through this example.", answer: "7", explanation: "A long explanation for this scaffold item.", difficultyEst: 3 }, "scaffold_steps"],
      ["scaffold with leaked key", { kind: "scaffold", lcId: LC, grade: "5", question: "Work through this example.", answer: "7", explanation: "A long explanation for this scaffold item.", difficultyEst: 3, body: { workedExample: { problem: "3 + 4", solution: "7", correct_answer: "7" }, steps: [] } }, "scaffold_key_leak"],
    ];
    assert.ok(cases.length >= 40, `expected >=40 fixtures, got ${cases.length}`);
    for (const [label, raw, reason] of cases) {
      const got = reasons(
        raw,
        reason === "near_duplicate" ? ["What is the value of the expression three plus four?"] : [],
      );
      assert.ok(got.includes(reason), `${label}: expected ${reason}, got ${got.join(",")}`);
    }
  });

  it("QB-V3: hash is stable across whitespace, case and option order", () => {
    const a = contentHash(goodMcq());
    const b = contentHash(
      goodMcq({
        question: "  what   is the VALUE of the expression three plus four? ",
        options: ["D) 12", "B) 7", "A) 5", "C) 9"],
      }),
    );
    assert.equal(a, b);
    assert.notEqual(a, contentHash(goodMcq({ answer: "9" })));
  });

  it("QB-V4: near-duplicate check masks numbers and allows numeric variants", () => {
    const a = "What is 2 plus 3 in this arithmetic exercise?";
    const b = "What is 7 plus 8 in this arithmetic exercise?";
    assert.ok(trigramSimilarity(a, b) > 0.9);
    assert.equal(isNearDuplicate(a, b), true);
    assert.equal(isNearDuplicate(a, "Completely different wording here"), false);
  });

  it("QB-V5: banned strings are shared with the legacy placeholder check", () => {
    for (const s of QBANK_BANNED_STRINGS) assert.equal(hasBannedString(`x ${s} y`), true);
    assert.equal(hasBannedString("2 + 2 = 4"), false);
  });
});

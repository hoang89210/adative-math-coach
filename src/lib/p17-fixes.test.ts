import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  mergeQuestionBatches,
  pureArithmeticValue,
  questionQualityIssue,
  referencesMissingVisual,
} from "./question-quality.ts";
import { parseDiagnosticQuestions } from "./diagnostic-questions.ts";
import { isTransientConnectionError } from "./db/client.ts";
import { scheduleAfterResponse } from "./after-response.ts";
import { validateQuestion } from "./qbank-validate.ts";
import { ingestQuestions } from "./qbank-serve.ts";
import { memoryQbankStore, resetQbankStoreForTests, setQbankStoreForTests } from "./qbank-store.ts";
import { parsePracticeQuestions } from "./practice-questions.ts";

describe("P17-B2 visual false positives and top-up", () => {
  it("keeps G6/G8 questions that describe data inline or ask about a concept", () => {
    for (const q of [
      "A histogram displays the following data: 3, 3, 4, 5, 5, 5, 6. What is the height of the bar for 5?",
      "A function is represented by the table: x: 0, 1, 2, 3; y: 5, 7, 9, 11. What is the initial value?",
      "Use the table: x: 1, 2, 3 and y: 4, 8, 12. Is y proportional to x?",
      "From the table, which rule relates x and y when x = 1 gives y = 4?",
      "In a scatter plot, if the points show a clear upward trend, what does this indicate?",
      "Which of the following shows the correct plot of the numbers 2, 4, 1, 3 on a number line?",
      "In a box plot, what does the line inside the box represent?",
      "According to the diagram, a triangle has three sides. How many sides does a square have?",
      "Look at the table. Which value is largest?",
    ]) {
      assert.equal(referencesMissingVisual(q), false, q);
    }
  });

  it("still rejects prompts that point at a missing visual", () => {
    for (const q of [
      "Based on the box plot below, what is the median?",
      "From the diagram above, what is the length of AB?",
      "Look at the table below. Which value of y corresponds to x = 2?",
      "The graph shown has what slope?",
      "As shown, which shape has 4 sides?",
    ]) {
      assert.equal(referencesMissingVisual(q), true, q);
    }
  });

  it("tops up a filtered batch with new items from the retry and drops repeats", () => {
    const a = [1, 2, 3, 4].map((n) => ({ id: "q" + n, question: "Skill question " + n + " about fractions" }));
    const b = [
      { id: "q1", question: "Skill question 2 about fractions" },
      { id: "q2", question: "Skill question 5 about fractions" },
      { id: "q3", question: "Skill question 6 about fractions" },
    ];
    const merged = mergeQuestionBatches(a, b, "q", 8);
    assert.equal(merged.length, 6);
    assert.deepEqual(merged.map((q) => q.id), ["q1", "q2", "q3", "q4", "q5", "q6"]);
    assert.equal(mergeQuestionBatches(a, b, "q", 5).length, 5);
  });

  it("diagnostic and practice generate routes merge attempts instead of replacing them", () => {
    for (const f of ["src/app/api/diagnostic/generate/route.ts", "src/app/api/practice/generate/route.ts"]) {
      const src = readFileSync(f, "utf8");
      assert.match(src, /mergeQuestionBatches\(/);
      assert.match(src, /attempt <= 2/);
    }
  });
});

describe("P17-B1 deterministic arithmetic verifier", () => {
  it("evaluates pure arithmetic prompts exactly", () => {
    assert.equal(pureArithmeticValue("What is 1/10 + 3/100?"), "13/100");
    assert.equal(pureArithmeticValue("Evaluate the expression: 3 × (4 + 5) - 6."), "21");
    assert.equal(pureArithmeticValue("Calculate 2/3 - 1/6"), "1/2");
    assert.equal(pureArithmeticValue("Find the value of (8 + 4) ÷ 3"), "4");
    assert.equal(pureArithmeticValue("What is 0.1 + 0.2?"), "3/10");
    assert.equal(pureArithmeticValue("What is 2 * 1 1/2?"), "3");
  });

  it("rejects the two reported wrong keys", () => {
    assert.equal(
      questionQualityIssue({
        question: "What is 1/10 + 3/100?",
        options: ["4/100", "1/10", "1/4", "1/2"],
        correct_answer: "4/100",
      }),
      "arithmetic_key_mismatch",
    );
    assert.equal(
      questionQualityIssue({
        question: "Evaluate the expression: 3 × (4 + 5) - 6.",
        options: ["12", "21", "15", "27"],
        correct_answer: "12",
      }),
      "arithmetic_key_mismatch",
    );
    assert.equal(
      questionQualityIssue({
        question: "What is 1/10 + 3/100?",
        options: ["A) 13/100", "B) 4/100", "C) 1/4", "D) 1/2"],
        correct_answer: "B) 4/100",
      }),
      "arithmetic_key_mismatch",
    );
    // correct key but the true value is missing from the choices
    assert.equal(
      questionQualityIssue({
        question: "What is 1/10 + 3/100?",
        options: ["4/100", "1/10", "1/4", "1/2"],
        correct_answer: "13/100",
      }) !== null,
      true,
    );
  });

  it("accepts correct keys, including equivalent forms and units", () => {
    assert.equal(
      questionQualityIssue({
        question: "Evaluate the expression: 3 × (4 + 5) - 6.",
        options: ["12", "21", "15", "27"],
        correct_answer: "21",
      }),
      null,
    );
    assert.equal(
      questionQualityIssue({ question: "Calculate 2/3 - 1/6", options: ["1/2", "1/3", "3/6", "2"] , correct_answer: "1/2" }),
      "duplicate_or_equivalent_choices",
    );
    assert.equal(
      questionQualityIssue({ question: "Calculate 2/3 - 1/6", type: "short", answer: "0.5" } as never),
      null,
    );
    assert.equal(
      questionQualityIssue({ question: "Find the value of (8 + 4) ÷ 3", options: ["4 cm", "3 cm", "5 cm"], correct_answer: "4 cm" }),
      null,
    );
  });

  it("skips word problems and expressions with variables", () => {
    for (const q of [
      "Simplify 2x + 3x - 5",
      "What is 1/2 divided by 4?",
      "A rectangle has a length of 5 cm and a width of 3 cm. What is the area?",
      "If x = 3, what is the value of the expression 2x + 5?",
      "Which number is greater: -3 or -2?",
    ]) {
      assert.equal(pureArithmeticValue(q), null, q);
    }
    const parsed = parseDiagnosticQuestions(
      [
        {
          question: "What is 1/10 + 3/100?",
          type: "multiple_choice",
          options: ["4/100", "1/10", "1/4", "1/2"],
          correct_answer: "4/100",
          target_component_id: "lc-a",
        },
        {
          question: "Evaluate the expression: 3 × (4 + 5) - 6.",
          type: "multiple_choice",
          options: ["12", "21", "15", "27"],
          correct_answer: "21",
          target_component_id: "lc-a",
        },
      ],
      ["lc-a"],
    );
    assert.deepEqual(parsed.map((q) => q.question), ["Evaluate the expression: 3 × (4 + 5) - 6."]);
  });

  it("prompts ask for a scratchpad check before correct_answer", () => {
    const diag = readFileSync("src/lib/prompts/diagnostic.ts", "utf8");
    const prac = readFileSync("src/app/api/practice/generate/route.ts", "utf8");
    for (const p of [diag, prac]) {
      assert.match(p, /"check":"1-2 short solving steps","correct_answer"/);
    }
  });
});

describe("P17-B4 transient DB retry and after() scheduling", () => {
  it("retries only transient connection errors", () => {
    assert.equal(isTransientConnectionError(new Error("Connection terminated due to connection timeout")), true);
    assert.equal(isTransientConnectionError(new Error("Connection terminated unexpectedly")), true);
    assert.equal(isTransientConnectionError(Object.assign(new Error("read"), { code: "ECONNRESET" })), true);
    assert.equal(isTransientConnectionError(Object.assign(new Error("connect"), { code: "ETIMEDOUT" })), true);
    assert.equal(isTransientConnectionError(Object.assign(new Error("canceling statement"), { code: "57014" })), false);
    assert.equal(isTransientConnectionError(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" })), false);
    assert.equal(isTransientConnectionError(new Error("relation does not exist")), false);
  });

  it("scheduleAfterResponse runs the task even outside a Next.js request scope", async () => {
    let ran = false;
    await scheduleAfterResponse(async () => {
      ran = true;
    });
    assert.equal(ran, true);
  });

  it("generate routes schedule qbank ingest through scheduleAfterResponse", () => {
    for (const f of ["src/app/api/diagnostic/generate/route.ts", "src/app/api/practice/generate/route.ts"]) {
      const src = readFileSync(f, "utf8");
      assert.match(src, /scheduleAfterResponse\(async \(\) => \{\s*await ingestQuestions\(/);
    }
    assert.match(readFileSync("src/lib/after-response.ts", "utf8"), /after\(run\)/);
  });
});

describe("P17-B1 scratchpad stripped and qbank gate", () => {
  const LC = "3e8126aa-6241-5782-9e20-7fa694a61e5a";
  const item = {
    question: "What is 1/10 + 3/100?",
    type: "multiple_choice",
    options: ["A) 13/100", "B) 4/100", "C) 1/4", "D) 1/2"],
    check: "1/10 = 10/100; 10/100 + 3/100 = 13/100",
    solutionSteps: "same",
    correct_answer: "A) 13/100",
    target_component_id: LC,
    explanation: "Convert to hundredths.",
  };

  it("never copies check/solutionSteps into parsed diagnostic or practice items", () => {
    const d = parseDiagnosticQuestions([item], [LC]);
    const pr = parsePracticeQuestions([item], LC);
    assert.equal(d.length, 1);
    assert.equal(pr.length, 1);
    for (const q of [...d, ...pr] as unknown as Record<string, unknown>[]) {
      assert.equal("check" in q, false);
      assert.equal("solutionSteps" in q, false);
    }
    assert.equal(JSON.stringify([d, pr]).includes("10/100 + 3/100"), false);
  });

  it("question-bank validation rejects wrong arithmetic keys", () => {
    const base = {
      kind: "mcq" as const,
      lcId: LC,
      grade: "4",
      question: "What is 1/10 + 3/100?",
      options: ["A) 4/100", "B) 1/10", "C) 1/4", "D) 1/2"],
      answer: "4/100",
      explanation: "Add the fractions by using a common denominator of 100.",
      difficultyEst: 3,
      genSource: "server" as const,
      origin: "diagnostic" as const,
    };
    const bad = validateQuestion(base, {});
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.ok(bad.reasons.includes("arithmetic_key_mismatch"), bad.reasons.join(","));
    const good = validateQuestion(
      { ...base, options: ["A) 13/100", "B) 4/100", "C) 1/4", "D) 1/2"], answer: "13/100" },
      {},
    );
    assert.equal(good.ok, true, good.ok ? "" : good.reasons.join(","));
  });
});

describe("P17-B4 fill ingest persists", () => {
  it("ingestQuestions writes validated items to the question bank store", async () => {
    resetQbankStoreForTests();
    setQbankStoreForTests(memoryQbankStore);
    try {
      await ingestQuestions(
        [
          {
            kind: "mcq",
            lcId: "3e8126aa-6241-5782-9e20-7fa694a61e5a",
            grade: "4",
            question: "What is 1/10 + 3/100?",
            options: ["A) 13/100", "B) 4/100", "C) 1/4", "D) 1/2"],
            answer: "A) 13/100",
            explanation: "Convert to hundredths.",
            difficultyEst: 3,
            genSource: "server",
            origin: "diagnostic",
          },
        ],
        [null],
      );
      const counts = await memoryQbankStore.countsByStatus();
      assert.equal(counts.candidate + counts.verified, 1);
    } finally {
      setQbankStoreForTests(null);
      resetQbankStoreForTests();
    }
  });
});

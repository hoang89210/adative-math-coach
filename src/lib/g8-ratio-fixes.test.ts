import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  choicesEquivalent,
  hasDuplicateOrEquivalentChoices,
  pureArithmeticValue,
  questionQualityIssue,
  referencesMissingVisual,
} from "./question-quality.ts";
import { MAX_DIAGNOSTIC_QUESTIONS, parseDiagnosticQuestions } from "./diagnostic-questions.ts";
import { buildDiagnosticSystemPrompt } from "./prompts/diagnostic.ts";

const IDS = ["g8-a", "g8-b", "g8-c", "g8-d", "g8-e", "g8-f", "g8-g"];

describe("Grade 8 diagnostic generation", () => {
  it("the diagnostic prompt states the exact number of questions", () => {
    const p = buildDiagnosticSystemPrompt("8", { jurisdiction: "Multi-State", componentCount: 7 });
    assert.match(p, /Write exactly 7 questions/);
    assert.match(p, /MUST contain 7 items/);
    const legacy = buildDiagnosticSystemPrompt("8", { jurisdiction: "Multi-State" });
    assert.match(legacy, /Exactly one question per provided learning component/);
  });

  const realistic = [
    {
      question: "Solve for x: 3x + 5 = 20.",
      type: "multiple_choice",
      options: ["A) 3", "B) 5", "C) 15", "D) 25"],
      correct_answer: "B) 5",
      target_component_id: "g8-a",
    },
    {
      question: "A line passes through (0, 2) and (3, 8). What is the slope of the line?",
      type: "short_answer",
      correct_answer: "2",
      target_component_id: "g8-b",
    },
    {
      question: "What is the y-intercept of the line y = -4x + 7?",
      type: "multiple_choice",
      options: ["7", "-4", "4", "-7"],
      correct_answer: "7",
      target_component_id: "g8-b",
    },
    {
      question: "Solve the system: y = 2x + 1 and y = -x + 7. What is the value of x?",
      type: "multiple_choice",
      options: ["1", "2", "3", "5"],
      correct_answer: "2",
      target_component_id: "g8-c",
    },
    {
      question: "Which of the following is 0.00056 written in scientific notation?",
      type: "multiple_choice",
      options: ["5.6 x 10^-4", "5.6 x 10^4", "56 x 10^-5", "5.6 x 10^-3"],
      correct_answer: "5.6 x 10^-4",
      target_component_id: "g8-d",
    },
    {
      question: "Simplify: (2^3)^2 / 2^4.",
      type: "multiple_choice",
      options: ["2", "4", "8", "16"],
      correct_answer: "4",
      target_component_id: "g8-d",
    },
    {
      question: "A right triangle has legs of length 6 cm and 8 cm. How long is the hypotenuse?",
      type: "multiple_choice",
      options: ["10 cm", "14 cm", "12 cm", "48 cm"],
      correct_answer: "10 cm",
      target_component_id: "g8-e",
    },
    {
      question: "In a scatter plot, points are clustered around a line with a positive slope. What does this indicate about the relationship between the two variables?",
      type: "multiple_choice",
      options: ["No relationship", "Negative correlation", "Positive correlation", "Random relationship"],
      correct_answer: "Positive correlation",
      target_component_id: "g8-f",
    },
    {
      question: "From the table below, find the initial value of the function represented: x: 0, 1, 2, 3; y: 5, 7, 9, 11. What is the initial value when x = 0?",
      type: "short_answer",
      correct_answer: "5",
      target_component_id: "g8-g",
    },
    {
      question: "What is the effect of dilating a rectangle with vertices at (1, 1), (1, 3), (4, 1), and (4, 3) by a factor of 3 centered at the origin?",
      type: "multiple_choice",
      options: [
        "(3, 3), (3, 9), (12, 3), (12, 9)",
        "(1, 1), (1, 3), (4, 1), (4, 3)",
        "(0.33, 0.33), (0.33, 1), (1.33, 0.33), (1.33, 1)",
        "(4, 4), (4, 6), (7, 4), (7, 6)",
      ],
      correct_answer: "(3, 3), (3, 9), (12, 3), (12, 9)",
      target_component_id: "g8-e",
    },
    {
      question: "Evaluate the expression 3 x 10^4 + 2 x 10^3.",
      type: "short_answer",
      correct_answer: "32000",
      target_component_id: "g8-d",
    },
  ];

  it("realistic Grade 8 questions pass the parser and quality checks", () => {
    for (const q of realistic) {
      assert.equal(
        questionQualityIssue({
          question: q.question,
          options: q.type === "multiple_choice" ? q.options : undefined,
          correct_answer: q.correct_answer,
        }),
        null,
        q.question,
      );
    }
    const parsed = parseDiagnosticQuestions(realistic, IDS);
    assert.ok(realistic.length > MAX_DIAGNOSTIC_QUESTIONS);
    assert.ok(parsed.length >= 6);
  });

  it("the arithmetic verifier does not misread exponents, scientific notation or equations", () => {
    for (const q of [
      "Simplify: (2^3)^2 / 2^4.",
      "Evaluate the expression 3 x 10^4 + 2 x 10^3.",
      "What is 5.6 x 10^-4 as a decimal?",
      "Solve for x: 3x + 5 = 20.",
      "What is the slope of the line through (0, 2) and (3, 8)?",
    ]) {
      assert.equal(pureArithmeticValue(q), null, q);
    }
  });

  it("a visual reference whose data is written inline is not treated as missing", () => {
    assert.equal(
      referencesMissingVisual(
        "From the table below, find the initial value of the function represented: x: 0, 1, 2, 3; y: 5, 7, 9, 11.",
      ),
      false,
    );
    assert.equal(
      referencesMissingVisual("The scatter plot below shows the points (1, 2), (2, 4), (3, 5). What is the trend?"),
      false,
    );
    // Still rejected when no data is given.
    assert.equal(referencesMissingVisual("Based on the box plot below, what is the median?"), true);
    assert.equal(referencesMissingVisual("Look at the table below. Which value of y corresponds to x = 2?"), true);
  });
});

describe("equivalent ratio choices", () => {
  it("treats a:b and ka:kb as equivalent", () => {
    assert.equal(choicesEquivalent("3:10", "6:20"), true);
    assert.equal(choicesEquivalent("3 : 10", "6 : 20"), true);
    assert.equal(choicesEquivalent("A) 1:2", "C) 2:4"), true);
    assert.equal(choicesEquivalent("1.5:3", "1:2"), true);
    assert.equal(choicesEquivalent("2:4:6", "1:2:3"), true);
  });

  it("does not equate different or reversed ratios", () => {
    assert.equal(choicesEquivalent("3:10", "10:3"), false);
    assert.equal(choicesEquivalent("3:10", "3:5"), false);
    assert.equal(choicesEquivalent("3:10", "3"), false);
  });

  it("rejects the reported Grade 6 ratio item with 3:10 and 6:20", () => {
    assert.equal(
      hasDuplicateOrEquivalentChoices(["3:10", "6:20", "6:10", "3:5"]),
      true,
    );
    assert.equal(
      questionQualityIssue({
        question: "A box contains 6 red balls, 4 blue balls, and 10 green balls. What is the ratio of red balls to total balls?",
        options: ["3:10", "6:20", "6:10", "3:5"],
        correct_answer: "3:10",
      }),
      "duplicate_or_equivalent_choices",
    );
    assert.equal(hasDuplicateOrEquivalentChoices(["3:10", "10:3", "6:10", "1:5"]), false);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDiagnosticQuestions } from "./diagnostic-questions.ts";
import { parsePracticeQuestions } from "./practice-questions.ts";
import { validateQuestion } from "./qbank-validate.ts";
import { getStandardIndex } from "./data/learning-components.ts";
import { buildDiagnosticSystemPrompt } from "./prompts/diagnostic.ts";
import {
  choicesEquivalent,
  hasDuplicateOrEquivalentChoices,
  questionQualityIssue,
  referencesMissingVisual,
} from "./question-quality.ts";
import { reSolvePassed, shortAnswerReSolvePassed } from "./qbank-select.ts";
import { readFileSync } from "node:fs";

const IDS = ["lc-a", "lc-b"];

describe("P13-B3 question quality", () => {
  it("detects verbatim duplicate choices (G10: '70 degrees' twice)", () => {
    assert.equal(hasDuplicateOrEquivalentChoices(["70 degrees", "40 degrees", "70 degrees", "80 degrees"]), true);
    assert.equal(hasDuplicateOrEquivalentChoices(["A) 70 degrees", "B) 40 degrees", "C. 70 Degrees", "D) 80 degrees"]), true);
  });

  it("detects mathematically equivalent choices (G10: 1/2 vs 5/10, 0.5 vs 1/2)", () => {
    assert.equal(choicesEquivalent("1/2", "5/10"), true);
    assert.equal(hasDuplicateOrEquivalentChoices(["A) 1/2", "B) 5/10", "C) 3/10", "D) 1/5"]), true);
    assert.equal(hasDuplicateOrEquivalentChoices(["0.5", "1/2", "1/3", "1/4"]), true);
    assert.equal(hasDuplicateOrEquivalentChoices(["A) 37/100", "B) 34/100", "C) 7/110", "D) 7/100"]), false);
  });

  it("flags prompts that reference an unseen visual", () => {
    for (const q of [
      "Based on the box plot below, what is the median?",
      "The graph above shows a line. What is its slope?",
      "As shown, which shape has 4 sides?",
      "What is the median of the data shown below?",
      "Look at the table below. Which value of y corresponds to x = 2?",
      "According to the diagram above, what is the length of side AB?",
    ]) {
      assert.equal(referencesMissingVisual(q), true, q);
    }
  });

  it("does not flag normal math phrases or inline data", () => {
    for (const q of [
      "Which temperature is below zero?",
      "A shirt costs below $20. How much change do you get from $20?",
      "A city is 50 m above sea level. How far below sea level is a cave at -20 m?",
      "Which number is above 50?",
      "In a box plot, what does the line inside the box represent?",
      "A histogram displays the following data: 3, 3, 4, 5, 5, 5, 6. What is the height of the bar for 5?",
      "In a scatter plot, if the points show a clear upward trend, what does this indicate?",
      "A function is represented by the table: x: 0, 1, 2, 3; y: 5, 7, 9, 11. What is the initial value?",
    ]) {
      assert.equal(referencesMissingVisual(q), false, q);
    }
    assert.equal(referencesMissingVisual("Use the diagram below <svg></svg>"), false);
  });

  it("diagnostic parser drops P13-B3 defects but keeps good items", () => {
    const raw = [
      { question: "In triangle ABC, angle A is 40 degrees and angle B is 70 degrees. What is angle C?", type: "multiple_choice", options: ["70 degrees", "40 degrees", "70 degrees", "80 degrees"], correct_answer: "70 degrees", target_component_id: "lc-a" },
      { question: "A bag contains 3 red, 5 blue, and 2 green marbles. What is the probability of drawing a blue marble?", type: "multiple_choice", options: ["A) 1/2", "B) 5/10", "C) 3/10", "D) 1/5"], correct_answer: "A) 1/2", target_component_id: "lc-a" },
      { question: "Based on the box plot below, what is the median of the data?", type: "multiple_choice", options: ["3", "4", "5", "6"], correct_answer: "4", target_component_id: "lc-b" },
      { question: "What is 3/10 + 4/100?", type: "multiple_choice", options: ["A) 37/100", "B) 34/100", "C) 7/110", "D) 7/100"], correct_answer: "B) 34/100", target_component_id: "lc-b" },
      { question: "Which temperature is below zero?", type: "multiple_choice", options: ["-3", "3", "5", "8"], correct_answer: "-3", target_component_id: "lc-a" },
    ];
    const out = parseDiagnosticQuestions(raw, IDS);
    assert.deepEqual(out.map((q) => q.question), [
      "What is 3/10 + 4/100?",
      "Which temperature is below zero?",
    ]);
    assert.deepEqual(out.map((q) => q.id), ["q1", "q2"]);
  });

  it("practice parser drops P13-B3 defects but keeps good items", () => {
    const raw = [
      { question: "In triangle ABC, angle A is 40 degrees and angle B is 70 degrees. What is angle C?", type: "multiple_choice", options: ["70 degrees", "40 degrees", "70 degrees", "80 degrees"], correct_answer: "70 degrees" },
      { question: "Based on the box plot below, what is the median of the data?", type: "multiple_choice", options: ["3", "4", "5", "6"], correct_answer: "4" },
      { question: "A shirt costs below $20 and you pay with $20. Which expression gives the change?", type: "multiple_choice", options: ["20 - p", "20 + p", "p - 20", "p"], correct_answer: "20 - p" },
    ];
    const out = parsePracticeQuestions(raw, "lc-a");
    assert.deepEqual(out.map((q) => q.question), [
      "A shirt costs below $20 and you pay with $20. Which expression gives the change?",
    ]);
  });

  it("qbank validator rejects duplicate/equivalent choices and missing visuals", () => {
    const lcId = [...getStandardIndex().components.keys()][0];
    const base = {
      kind: "mcq" as const,
      lcId,
      grade: "8",
      explanation: "Subtract the known angles from 180 degrees to find the missing angle.",
      difficultyEst: 3,
    };
    const dup = validateQuestion({ ...base, question: "In triangle ABC, angle A is 40 degrees and angle B is 70 degrees. What is angle C?", options: ["70 degrees", "40 degrees", "70 degrees", "80 degrees"], answer: "70 degrees" });
    assert.equal(dup.ok, false);
    const eq = validateQuestion({ ...base, question: "A bag contains 3 red, 5 blue, and 2 green marbles. What is the probability of drawing blue?", options: ["1/2", "5/10", "3/10", "1/5"], answer: "1/2" });
    assert.equal(eq.ok, false);
    const vis = validateQuestion({ ...base, question: "Based on the box plot below, what is the median of the data shown?", options: ["3", "4", "5", "6"], answer: "4" });
    assert.equal(vis.ok, false);
    if (!vis.ok) assert.ok(vis.reasons.includes("missing_visual"));
    assert.equal(questionQualityIssue({ question: "Which number is above 50?", options: ["40", "60", "30"] }), null);
  });

  it("re-solve gate stays tight for MCQ and short answer", () => {
    assert.equal(reSolvePassed(1, { chosenIndex: 1, otherCorrect: [], confident: true }), true);
    // G8 q2 style: solver finds other correct options -> reject
    assert.equal(reSolvePassed(1, { chosenIndex: 1, otherCorrect: [0, 2], confident: true }), false);
    assert.equal(reSolvePassed(1, { chosenIndex: 1, confident: true }), false);
    assert.equal(reSolvePassed(-1, { chosenIndex: -1, otherCorrect: [], confident: true }), false);
    // G4 q7 style: keyed 37/100 but solver gets 34/100 -> reject
    assert.equal(shortAnswerReSolvePassed("37/100", { answer: "34/100", confident: true }), false);
    assert.equal(shortAnswerReSolvePassed("34/100", { answer: "17/50", confident: true }), true);
  });

  it("generation prompts forbid duplicate/equivalent options and unseen visuals and require checking arithmetic", () => {
    const diag = buildDiagnosticSystemPrompt("4");
    const prac = readFileSync("src/app/api/practice/generate/route.ts", "utf8");
    for (const prompt of [diag, prac]) {
      assert.match(prompt, /never include two choices that are mathematically equivalent/);
      assert.match(prompt, /Exactly ONE option may be correct/);
      assert.match(prompt, /Never refer to a diagram, figure, graph, plot, chart, table/);
      assert.match(prompt, /solve the problem yourself step by step and check the arithmetic/);
    }
  });
});

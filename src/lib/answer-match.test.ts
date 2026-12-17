import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answersEquivalent, gradeAnswer, parseNumber } from "./answer-match.ts";

/**
 * One answer comparison for every grader (diagnostic, practice, scaffold, demo).
 * Number format is Western: "." is the decimal point, "," only groups thousands.
 */
describe("answersEquivalent — equivalent forms are accepted", () => {
  const ok: Array<[string, string]> = [
    ["6", "6"],
    ["6", "6.0"],
    ["6", "x = 6"],
    ["x = 6", "6"],
    ["1/2", "0.5"],
    ["0.5", "1/2"],
    ["1/2", "1 / 2"],
    ["5/8", "5/ 8"],
    ["1 1/2", "1.5"],
    ["$12", "12"],
    ["1200", "1,200"],
    ["1200", "$1,200"],
    ["1234567", "1,234,567"],
    ["-3/4", "-0.75"],
    ["0.5", ".5"],
    ["(2, 3)", "(2,3)"],
    ["(x+2)(x+3)", "(x + 3)(x + 2)"],
    ["Triangle", "triangle"],
  ];
  for (const [expected, given] of ok) {
    it(`accepts "${given}" for "${expected}"`, () => assert.equal(answersEquivalent(expected, given), true));
  }
});

describe("answersEquivalent — wrong answers are rejected", () => {
  const bad: Array<[string, string]> = [
    ["6", "7"],
    ["15", "1,5"], // comma is never a decimal point: "1,5" is not 15
    ["1.5", "1,5"], // Western format: "1,5" is not 1.5 either
    ["12", "1,2"],
    ["1200", "1,20"],
    ["0.5", "1/3"],
    ["1/2", "1/0"],
    ["6", "x = 7"],
    ["(x+2)(x+3)", "(x+2)(x+4)"],
    ["6", "six"],
  ];
  for (const [expected, given] of bad) {
    it(`rejects "${given}" for "${expected}"`, () => assert.equal(answersEquivalent(expected, given), false));
  }
  it("empty answer or empty key is never correct", () => {
    assert.equal(answersEquivalent("6", ""), false);
    assert.equal(answersEquivalent("6", "   "), false);
    assert.equal(answersEquivalent("", "6"), false);
  });
});

describe("parseNumber — Western format", () => {
  it("reads decimals, fractions, mixed numbers and grouped thousands", () => {
    assert.equal(parseNumber("6.0"), 6);
    assert.equal(parseNumber("-3/4"), -0.75);
    assert.equal(parseNumber("1 1/2"), 1.5);
    assert.equal(parseNumber("1,200"), 1200);
    assert.equal(parseNumber("1,200.5"), 1200.5);
    assert.equal(parseNumber("$1,200"), 1200);
  });
  it("a comma that is not a thousands group is not a number", () => {
    assert.equal(parseNumber("1,5"), null);
    assert.equal(parseNumber("1,20"), null);
    assert.equal(parseNumber("1,2345"), null);
    assert.equal(parseNumber("abc"), null);
  });
});

describe("gradeAnswer — multiple choice keeps option semantics", () => {
  const mc = { correct_answer: "3/4", options: ["1/2", "3/4", "1/4", "2/3"] };
  it("accepts the option text and its letter", () => {
    assert.equal(gradeAnswer(mc, "3/4"), true);
    assert.equal(gradeAnswer(mc, "b"), true);
    assert.equal(gradeAnswer(mc, "B."), true);
    assert.equal(gradeAnswer(mc, "b)"), true);
  });
  it("rejects another option or another letter", () => {
    assert.equal(gradeAnswer(mc, "1/2"), false);
    assert.equal(gradeAnswer(mc, "a"), false);
  });
  it("a numerically equal but different option is not the answer", () => {
    // 6/8 equals 3/4, but in multiple choice the learner must pick the keyed option.
    const tricky = { correct_answer: "3/4", options: ["6/8", "3/4", "1/4", "2/3"] };
    assert.equal(gradeAnswer(tricky, "6/8"), false);
  });
  it("letter-prefixed keys: 'b' and the bare text both match 'B) 5/8'", () => {
    assert.equal(gradeAnswer({ correct_answer: "B) 5/8" }, "b"), true);
    assert.equal(gradeAnswer({ correct_answer: "B) 5/8" }, "B) 5/8"), true);
    assert.equal(gradeAnswer({ correct_answer: "B) 5/8" }, "c"), false);
  });
  it("short answer uses equivalence", () => {
    assert.equal(gradeAnswer({ correct_answer: "6" }, "6.0"), true);
    assert.equal(gradeAnswer({ correct_answer: "15" }, "1,5"), false);
  });
});

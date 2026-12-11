import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answersMatch, gradeScaffoldAnswer, numericValue } from "./scaffolding.ts";

/** N3 (REPORT2): equivalent answers are accepted; wrong or empty ones are not. */
describe("scaffold answer equivalence", () => {
  const ok: Array<[string, string]> = [
    ["6", "x=6"],
    ["x = 6", "6"],
    ["6", "6.0"],
    ["0.5", "1/2"],
    ["1/2", "0.5"],
    ["3/4", "6/8"],
    ["1 1/2", "1.5"],
    ["1200", "$1,200"],
    ["(x+2)(x+3)", "(x+3)(x+2)"],
  ];
  for (const [expected, given] of ok) {
    it(`accepts ${given} for ${expected}`, () => assert.equal(gradeScaffoldAnswer(expected, given), true));
  }
  const bad: Array<[string, string]> = [
    ["6", "7"],
    ["0.5", "1/3"],
    ["6", "x=7"],
    ["1/2", "1/0"],
    ["(x+2)(x+3)", "(x+2)(x+4)"],
  ];
  for (const [expected, given] of bad) {
    it(`rejects ${given} for ${expected}`, () => assert.equal(gradeScaffoldAnswer(expected, given), false));
  }
  it("no answer typed or no key -> never graded correct", () => {
    assert.equal(gradeScaffoldAnswer("6", ""), false);
    assert.equal(gradeScaffoldAnswer("6", "   "), false);
    assert.equal(gradeScaffoldAnswer("", "6"), false);
    assert.equal(gradeScaffoldAnswer("", ""), false);
  });
  it("numericValue", () => {
    assert.equal(numericValue("-3/4"), -0.75);
    assert.equal(numericValue("abc"), null);
    assert.equal(answersMatch("6", "six"), false);
  });
});

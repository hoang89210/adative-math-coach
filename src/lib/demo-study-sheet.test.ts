import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { demoStudySheet } from "./demo";

/** N11: the demo worked example is a saved math problem, not roadmap study-move instructions. */
test("N11: worked example comes from the saved sample question", () => {
  const sheet = demoStudySheet(
    { skill: "Fractions", studyMoves: ["Restate what you know", "Do one step"] },
    { question: "A bar is split into 6 equal parts. You shade 2. What fraction is not shaded?", correct_answer: "B) 4/6", explanation: "4 of the 6 equal parts are not shaded." },
  );
  assert.match(sheet.workedExample.problem, /bar is split into 6/);
  assert.match(sheet.workedExample.solution, /4 of the 6/);
  assert.match(sheet.workedExample.solution, /Answer: 4\/6/);
  assert.equal(sheet.workedExample.problem.includes("Restate"), false);
});

test("N11: a skill without a saved sample says so instead of inventing a problem", () => {
  const sheet = demoStudySheet({ skill: "Compare fractions", studyMoves: ["Restate what you know"] });
  assert.match(sheet.workedExample.problem, /No saved worked example/);
  assert.equal(JSON.stringify(sheet.workedExample).includes("Restate"), false);
});

test("N11: results page passes the saved sample question to the demo sheet", () => {
  assert.match(readFileSync("src/app/results/page.tsx", "utf8"), /demoStudySheet\(p, data\.demoPractice\?\.\[p\.componentId\]\?\.\[0\]\)/);
});

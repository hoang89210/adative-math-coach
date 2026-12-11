import assert from "node:assert/strict";
import { test } from "node:test";
import { publicPracticeQuestion } from "./practice-questions";
import type { PracticeQuestion } from "./types/quiz";

/** M4: the browser never receives a practice answer key or explanation. */
const q: PracticeQuestion = {
  id: "q1",
  question: "2+2?",
  type: "multiple_choice",
  options: ["3", "4"],
  correct_answer: "4",
  target_component_id: "c1",
  explanation: "because four",
};

test("publicPracticeQuestion strips correct_answer and explanation", () => {
  const pub = publicPracticeQuestion(q) as Record<string, unknown>;
  assert.equal("correct_answer" in pub, false);
  assert.equal("explanation" in pub, false);
  assert.equal(pub.id, "q1");
  assert.deepEqual(pub.options, ["3", "4"]);
  assert.equal(JSON.stringify(pub).includes("four"), false);
});

test("generate route serialises questions through publicPracticeQuestion; record reveals per answered item", async () => {
  const { readFileSync } = await import("node:fs");
  const gen = readFileSync("src/app/api/practice/generate/route.ts", "utf8");
  assert.match(gen, /questions: questions\.map\(publicPracticeQuestion\)/);
  const rec = readFileSync("src/app/api/practice/record/route.ts", "utf8");
  assert.match(rec, /results: gradedItems\s*\.filter\(\(item\) => answeredIds\.has\(item\.id\)\)/);
});

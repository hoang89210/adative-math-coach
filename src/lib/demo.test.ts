import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { demoStudySheet, nearestDemoGrade, scoreDemoAnswers } from "./demo.ts";
import { llmCacheKey } from "./llm-cache.ts";

describe("nearestDemoGrade", () => {
  it("maps K-12 onto the three saved samples", () => {
    assert.equal(nearestDemoGrade("K"), "4");
    assert.equal(nearestDemoGrade("4"), "4");
    assert.equal(nearestDemoGrade("7"), "7");
    assert.equal(nearestDemoGrade("8"), "7");
    assert.equal(nearestDemoGrade("10"), "10");
    assert.equal(nearestDemoGrade("12"), "10");
  });
});

describe("scoreDemoAnswers", () => {
  it("scores locally and does not need a server", () => {
    const scored = scoreDemoAnswers(
      [
        { id: "q1", correct_answer: "B) 5/8", target_component_id: "fractions" },
        { id: "q2", correct_answer: "750", target_component_id: "subtract" },
      ],
      [
        { questionId: "q1", answer: "b" },
        { questionId: "q2", answer: "700" },
      ],
      [
        { id: "fractions", description: "fractions" },
        { id: "subtract", description: "subtract" },
      ],
    );
    assert.equal(scored.score, 1);
    assert.equal(scored.percent, 50);
    assert.equal(scored.weakComponents.length, 1);
  });
});

describe("demoStudySheet", () => {
  it("builds a sheet from the saved plan so the button can open it without a key", () => {
    const sheet = demoStudySheet({
      skill: "Find a fraction of a whole that is left",
      whyNow: "Start here.",
      masteryLooksLike: "You can write the fraction that is left.",
      studyMoves: ["Name the whole.", "Count the parts left."],
    });
    assert.equal(sheet.title, "Find a fraction of a whole that is left");
    assert.match(sheet.keyIdea, /fraction that is left/);
    // N11: study moves are instructions, not the worked example
    assert.match(sheet.workedExample.problem, /No saved worked example/);
  });
});

describe("llmCacheKey", () => {
  it("changes when the prompt changes and stays stable otherwise", () => {
    const a = llmCacheKey({ model: "gpt-4o-mini", system: "s", user: "u", temperature: 0.4 });
    const b = llmCacheKey({ model: "gpt-4o-mini", system: "s", user: "u", temperature: 0.4 });
    const c = llmCacheKey({ model: "gpt-4o-mini", system: "s", user: "other", temperature: 0.4 });
    assert.equal(a, b);
    assert.notEqual(a, c);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getGradeBand } from "./grades.ts";
import {
  buildSystemPrompt,
  foundationReviewCopy,
  getCoachIntro,
  localStudyMoves,
} from "./prompts/index.ts";

describe("grade bands", () => {
  it("maps K–12 onto four bands", () => {
    assert.equal(getGradeBand("K"), "K-2");
    assert.equal(getGradeBand("k"), "K-2");
    assert.equal(getGradeBand("2"), "K-2");
    assert.equal(getGradeBand("4"), "3-5");
    assert.equal(getGradeBand("8"), "6-8");
    assert.equal(getGradeBand("10"), "9-12");
    assert.equal(getGradeBand("12"), "9-12");
  });
});

describe("diagnostic prompts", () => {
  it("keeps the JSON contract and splits K-2 from high school", () => {
    const early = buildSystemPrompt("2", "diagnostic", { jurisdiction: "Multi-State" });
    const hs = buildSystemPrompt("10", "diagnostic");
    const senior = buildSystemPrompt("12", "diagnostic", { jurisdiction: "California" });

    for (const prompt of [early, hs, senior]) {
      assert.match(prompt, /"questions"/);
      assert.match(prompt, /target_component_id/);
      assert.match(prompt, /multiple_choice/);
    }

    assert.notEqual(early, hs);
    assert.match(early, /Do NOT use variables|variables, equations/i);
    assert.match(early, /concrete|counters|blocks/i);
    assert.doesNotMatch(early, /function notation/i);

    assert.match(hs, /baby talk/i);
    assert.match(hs, /algebra\/functions\/geometry|Algebra, functions/i);
    assert.match(hs, /f\(2\) = 7/);
    assert.match(senior, /California/);
    assert.doesNotMatch(hs, /Chào em|bạn ơi/);
  });
});

describe("roadmap coach voice", () => {
  it("changes intro, system prompt, and local study moves by band", () => {
    const kIntro = getCoachIntro("K");
    const mid = getCoachIntro("8");
    const senior = getCoachIntro("12");
    assert.notEqual(kIntro, mid);
    assert.notEqual(mid, senior);
    assert.match(kIntro, /one small step/i);
    assert.match(senior, /unlock the rest/i);

    const kPrompt = buildSystemPrompt("2", "roadmap");
    const hsPrompt = buildSystemPrompt("10", "roadmap");
    assert.match(kPrompt, /"summary"/);
    assert.match(kPrompt, /studyMoves/);
    assert.match(kPrompt, /NOT a lesson plan/);
    assert.notEqual(kPrompt, hsPrompt);
    assert.match(hsPrompt, /misconception|algebraic/i);
    assert.match(kPrompt, /counting on/i);

    const kMoves = localStudyMoves("1").join(" ");
    const hsMoves = localStudyMoves("12").join(" ");
    assert.match(kMoves, /objects or drawings/);
    assert.match(hsMoves, /misconception/);
    assert.doesNotMatch(kMoves, /algebraic/);
  });

  it("writes foundation review lines in the grade voice", () => {
    const early = foundationReviewCopy("K", {
      depth: 1,
      targetLabel: "add within 10",
      rootLabel: "count on",
      sourceNote: "",
    });
    const hs = foundationReviewCopy("11", {
      depth: 2,
      targetLabel: "solve a linear system",
      rootLabel: "slope",
      sourceNote: "",
    });
    assert.match(early.whyNow, /easier/i);
    assert.match(hs.studyMoves.join(" "), /reason for each step/i);
    assert.notEqual(early.whyNow, hs.whyNow);
  });
});

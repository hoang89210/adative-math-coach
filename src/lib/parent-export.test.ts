import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { glossaryForText } from "./math-glossary.ts";
import { buildParentMarkdown, studySheetMarkdown } from "./parent-export.ts";
import { estimateStudyMinutes, formatStudyTime } from "./study-time.ts";

describe("buildParentMarkdown", () => {
  it("lists one learner and the first foundation gaps", () => {
    const md = buildParentMarkdown({
      publicCode: "MATH-ABC123",
      grade: "4",
      jurisdiction: "California",
      gaps: [
        {
          suggestion: "Practice equal parts before comparing fractions.",
          rootLabel: "4.NF.1",
          dataSource: "real",
          prompts: ["How many equal parts are left?"],
        },
      ],
    });
    assert.match(md, /MATH-ABC123/);
    assert.match(md, /not a class/);
    assert.match(md, /4\.NF\.1/);
    assert.match(md, /equal parts are left/);
    assert.doesNotMatch(md, /class code|assign practice/i);
  });
});

describe("study time and glossary", () => {
  it("estimates a grade 4 sheet as 9–12 minutes and rounds the label", () => {
    const time = estimateStudyMinutes({
      grade: "4",
      workedExamples: 1,
      practiceItems: 2,
    });
    assert.equal(time.low, 9);
    assert.equal(time.high, 12);
    assert.equal(formatStudyTime(time), "Khoảng 10–15 phút. Làm chậm vẫn được.");
  });

  it("finds equal parts and does not invent unknown words", () => {
    const terms = glossaryForText("Split the pizza into equal parts. The fraction left is greater than 3/8.");
    assert.equal(terms.some((t) => t.en === "equal parts" && t.vi === "phần bằng nhau"), true);
    assert.equal(terms.some((t) => t.en === "pizza"), false);
  });
});

describe("studySheetMarkdown", () => {
  it("includes the worked example", () => {
    const md = studySheetMarkdown({
      title: "Fractions",
      keyIdea: "Equal parts.",
      workedExample: { problem: "3 of 8", solution: "5 left" },
      commonMistakes: ["Counting the eaten slices as the answer"],
    });
    assert.match(md, /# Fractions/);
    assert.match(md, /5 left/);
  });
});

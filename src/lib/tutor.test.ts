import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { citationIsInSheet, tutorDocument } from "./tutor.ts";

describe("citationIsInSheet", () => {
  const doc = tutorDocument({
    title: "Fractions",
    keyIdea: "A fraction names equal parts of one whole.",
    problem: "3 of 8 slices are eaten.",
    solution: "5/8 of the pizza is left.",
  });

  it("accepts a quote from the sheet and rejects an outside sentence", () => {
    assert.equal(citationIsInSheet(doc, "equal parts of one whole"), true);
    assert.equal(citationIsInSheet(doc, "The student is weak at algebra."), false);
    assert.equal(citationIsInSheet(doc, "equal"), false);
  });
});

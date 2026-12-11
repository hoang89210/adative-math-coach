import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

const routes = [
  "src/app/api/diagnostic/generate/route.ts",
  "src/app/api/practice/generate/route.ts",
];

describe("no invented diagnostic or quiz answers", () => {
  for (const route of routes) {
    it(`${route} does not substitute a fake answer key`, () => {
      const source = fs.readFileSync(route, "utf8");
      assert.equal(source.includes("See explanation"), false);
      assert.equal(source.includes("fallbackQuestions"), false);
      assert.equal(source.includes("fallbackQuiz"), false);
    });
  }
});

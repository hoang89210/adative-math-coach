import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** N13: rememberLearnerCode must not be called twice in a row (dead duplication). */
test("N13: no consecutive duplicate rememberLearnerCode calls", () => {
  for (const f of ["src/app/page.tsx", "src/app/parent/page.tsx", "src/app/results/page.tsx"]) {
    let src = "";
    try {
      src = readFileSync(f, "utf8");
    } catch {
      continue;
    }
    const lines = src.split("\n").map((l) => l.trim()).filter(Boolean);
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].startsWith("rememberLearnerCode(") && lines[i] === lines[i - 1]) {
        assert.fail(f + ":" + (i + 1) + " duplicate " + lines[i]);
      }
    }
  }
});

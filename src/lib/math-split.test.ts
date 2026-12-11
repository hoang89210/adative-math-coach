import assert from "node:assert/strict";
import { test } from "node:test";
import { splitMath } from "./math-split";

test("splits inline and display LaTeX from plain text", () => {
  assert.deepEqual(splitMath("Add \\(\\frac{1}{2}\\) and $x^2$ now"), [
    { kind: "text", value: "Add " },
    { kind: "math", value: "\\frac{1}{2}", display: false },
    { kind: "text", value: " and " },
    { kind: "math", value: "x^2", display: false },
    { kind: "text", value: " now" },
  ]);
  assert.equal(splitMath("$$a+b$$")[0]?.display, true);
  assert.equal(splitMath("\\[x=1\\]")[0]?.display, true);
});

test("prices and plain text stay text", () => {
  assert.deepEqual(splitMath("It costs $5 and $10."), [{ kind: "text", value: "It costs $5 and $10." }]);
  assert.deepEqual(splitMath("no math"), [{ kind: "text", value: "no math" }]);
});

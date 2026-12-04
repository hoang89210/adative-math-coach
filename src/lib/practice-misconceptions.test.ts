import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { getMisconceptionsForComponent } from "./misconceptions";
import {
  hintsForWrongAnswers,
  pickPracticeMisconceptions,
  tagMisconceptionItems,
} from "./practice-misconceptions";

const lookup = (id: string, limit: number) =>
  (
    {
      lc1: [
        { id: "m1", description: "Adds denominators when adding fractions" },
        { id: "m1", description: "duplicate id" },
        { id: "m2", description: "  " },
        { id: "m3", description: "Thinks larger denominator means larger fraction" },
        { id: "m4", description: "Fourth" },
      ],
    } as Record<string, Array<{ id: string; description: string }>>
  )[id]?.slice(0, limit) ?? [];

const Q = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, explanation: `exp${i + 1}` }));

describe("pickPracticeMisconceptions", () => {
  test("dedupes, drops blanks, caps at 2", () => {
    const h = pickPracticeMisconceptions("lc1", lookup);
    assert.deepEqual(h.map((x) => x.id), ["m1", "m3"]);
  });
  test("unknown component -> []", () => {
    assert.deepEqual(pickPracticeMisconceptions("nope", lookup), []);
  });
  test("works with the real misconception-index", () => {
    const idx = JSON.parse(
      readFileSync(path.join(process.cwd(), "data", "misconception-index.json"), "utf8"),
    ) as { byComponentId: Record<string, unknown[]> };
    const lcId = Object.keys(idx.byComponentId)[0];
    const h = pickPracticeMisconceptions(lcId, getMisconceptionsForComponent);
    assert.ok(h.length >= 1 && h.length <= 2);
    assert.ok(h[0].description.length > 0);
  });
});

describe("tagMisconceptionItems", () => {
  const hints = [
    { id: "m1", description: "Adds denominators" },
    { id: "m3", description: "Bigger denominator = bigger fraction" },
  ];

  test("no hints -> questions untouched", () => {
    const qs = Q(3);
    assert.equal(tagMisconceptionItems(qs, [], []), qs);
  });

  test("honours valid LLM-chosen ids, ignores invalid ones", () => {
    const out = tagMisconceptionItems(Q(4), hints, [undefined, "m3", "bogus", "m1"]);
    assert.equal(out[1].misconception_id, "m3");
    assert.equal(out[3].misconception_id, "m1");
    assert.equal(out[2].misconception_id, undefined);
    assert.match(out[1].explanation, /Common mistake: Bigger denominator/);
  });

  test("unplaced hints go to the LAST questions (fallback quiz)", () => {
    const out = tagMisconceptionItems(Q(3), hints);
    assert.equal(out[0].misconception_id, undefined);
    assert.equal(out[2].misconception_id, "m1");
    assert.equal(out[1].misconception_id, "m3");
    assert.equal(out[2].misconception_hint, "Adds denominators");
  });

  test("never tags the same misconception twice", () => {
    const out = tagMisconceptionItems(Q(3), hints, ["m1", "m1", undefined]);
    assert.equal(out.filter((q) => q.misconception_id === "m1").length, 1);
    assert.equal(out.filter((q) => q.misconception_id).length, 2);
  });
});

describe("hintsForWrongAnswers", () => {
  const qs = [
    { id: "p1" },
    { id: "p2", misconception_id: "m1", misconception_hint: "A" },
    { id: "p3", misconception_id: "m3", misconception_hint: "B" },
  ];
  test("returns hints only for wrong targeted items", () => {
    assert.deepEqual(hintsForWrongAnswers(qs, ["p1", "p3"]), [{ id: "m3", description: "B" }]);
  });
  test("all correct -> []", () => {
    assert.deepEqual(hintsForWrongAnswers(qs, []), []);
  });
});

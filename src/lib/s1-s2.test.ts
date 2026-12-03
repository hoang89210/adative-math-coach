import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { selectByJurisdiction } from "./data/learning-components.ts";
import { resolveJurisdiction } from "./jurisdictions.ts";
import { selectMisconceptionsForWeak } from "./misconceptions.ts";
import type { LearningComponent } from "./data/types.ts";

const known = ["Multi-State", "California", "Texas"];

function lc(
  id: string,
  jurisdiction: string,
): LearningComponent {
  return {
    id,
    description: id,
    relatedStandards: [
      {
        id: `${id}-std`,
        code: "4.NF.1",
        description: "fractions",
        gradeLevel: ["4"],
        jurisdiction,
      },
    ],
  };
}

describe("resolveJurisdiction", () => {
  it("defaults empty input and accepts aliases", () => {
    assert.equal(resolveJurisdiction("", known).ok && resolveJurisdiction("", known).value, "Multi-State");
    assert.equal(
      resolveJurisdiction("ccss", known).ok && resolveJurisdiction("ccss", known).value,
      "Multi-State",
    );
    assert.equal(
      resolveJurisdiction("california", known).ok &&
        resolveJurisdiction("california", known).value,
      "California",
    );
  });

  it("rejects unknown names", () => {
    const out = resolveJurisdiction("Narnia", known);
    assert.equal(out.ok, false);
  });
});

describe("selectByJurisdiction", () => {
  it("keeps a state slice instead of the whole catalog", () => {
    const list = [
      lc("ca-1", "California"),
      lc("ca-2", "California"),
      lc("ca-3", "California"),
      lc("ca-4", "California"),
      lc("ca-5", "California"),
      lc("tx", "Texas"),
    ];
    const selected = selectByJurisdiction(list, "California");
    assert.equal(selected.supplemented, false);
    assert.equal(selected.matched, 5);
    assert.equal(selected.components.some((c) => c.id === "tx"), false);
  });

  it("supplements a thin state slice with Multi-State only", () => {
    const list = [lc("ca", "California"), lc("ms", "Multi-State"), lc("tx", "Texas")];
    const selected = selectByJurisdiction(list, "California", 5);
    assert.equal(selected.supplemented, true);
    assert.deepEqual(
      selected.components.map((c) => c.id),
      ["ca", "ms"],
    );
  });
});

describe("selectMisconceptionsForWeak", () => {
  it("attaches hints only for weak skills that have them", () => {
    const out = selectMisconceptionsForWeak(
      [
        { componentId: "a", description: "fractions" },
        { componentId: "b", description: "area" },
      ],
      (id) =>
        id === "a"
          ? [{ id: "m1", description: "Treats the numerator as the whole." }]
          : [],
    );
    assert.equal(out.length, 1);
    assert.equal(out[0]?.componentId, "a");
    assert.match(out[0]?.hints[0]?.description ?? "", /numerator/);
  });
});

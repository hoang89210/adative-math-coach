import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildClassExport, tallySharedGaps } from "./classroom-plan.ts";

describe("tallySharedGaps", () => {
  it("counts a gap once per student and ranks shared gaps first", () => {
    const gaps = tallySharedGaps([
      [
        { kind: "review", suggestion: "review fractions", rootLabel: "4.NF.1", componentId: "lc-a" },
        { kind: "review", suggestion: "again", rootLabel: "4.NF.1", componentId: "lc-a" },
      ],
      [{ kind: "review", suggestion: "review fractions", rootLabel: "4.NF.1", componentId: "lc-a" }],
      [{ kind: "diagnose", suggestion: "check area", rootLabel: null, componentId: "lc-b" }],
    ]);
    assert.equal(gaps[0]?.label, "4.NF.1");
    assert.equal(gaps[0]?.count, 2);
    assert.equal(gaps.find((g) => g.componentId === "lc-b")?.count, 1);
  });
});

describe("buildClassExport", () => {
  it("includes the cover, shared gaps, and assignments", () => {
    const md = buildClassExport({
      name: "Period 1",
      gradeBand: "3-5",
      jurisdiction: "California",
      studentCount: 2,
      gaps: [{ label: "4.NF.1", count: 2, componentId: "lc-a", kind: "review" }],
      assignments: [{ skill: "fractions", note: "do this first" }],
      lesson: "# Lesson",
    });
    assert.match(md, /# Period 1/);
    assert.match(md, /California/);
    assert.match(md, /4\.NF\.1 — 2 students/);
    assert.match(md, /fractions — do this first/);
    assert.match(md, /# Lesson/);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planTowardGoal, resolveStandardCode } from "./goal-plan.ts";

describe("F3 goal plan", () => {
  it("rejects an unknown code and resolves a real code in the learner's jurisdiction", () => {
    const missing = resolveStandardCode("NO.SUCH.1", "Multi-State");
    assert.equal(missing.match, null);

    const found = resolveStandardCode("5.OA.B.3", "Multi-State");
    assert.ok(found.match);
    assert.equal(found.match?.jurisdiction, "Multi-State");
  });

  it("marks a far deadline with no evidence as behind or on_track, never throws", () => {
    const found = resolveStandardCode("5.OA.B.3", "Multi-State");
    assert.ok(found.match);
    const plan = planTowardGoal({
      standardId: found.match!.id,
      deadline: "2026-12-18",
      posteriors: new Map(),
      now: new Date("2026-12-17T00:00:00Z"),
    });
    assert.ok(plan.status === "behind" || plan.status === "on_track");
    assert.ok(plan.path.some((step) => step.standardId === found.match!.id));
  });

  it("picks the learner's own jurisdiction when that state has the code", () => {
    const found = resolveStandardCode("5.OA.B.3", "Wyoming");
    assert.equal(found.match?.jurisdiction, "Wyoming");
    assert.notEqual(found.match?.id, resolveStandardCode("5.OA.B.3", "Multi-State").match?.id);
  });
});

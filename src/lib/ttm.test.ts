import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prior, updateBeta } from "./lc-mastery.ts";
import { clusterFromCode, estimateRemaining, itemsToMastery, planMinutesPerDay } from "./ttm.ts";

describe("T2-T4 estimate and plan", () => {
  it("is deterministic and mastered LCs add no minutes", () => {
    const mastered = updateBeta(updateBeta(updateBeta(prior(), true), true), true);
    const a = estimateRemaining({
      grade: "8",
      lcs: [{ id: "done", posterior: mastered }],
      seed: "learner-1",
    });
    const b = estimateRemaining({
      grade: "8",
      lcs: [{ id: "done", posterior: mastered }],
      seed: "learner-1",
    });
    assert.deepEqual(a, b);
    assert.equal(a.p50, 5);
  });

  it("a cold start is a prior and a slow pace raises the range", () => {
    const cold = estimateRemaining({ grade: "4", lcs: [{ id: "new" }], seed: "s" });
    assert.equal(cold.confidence, "prior");
    const slow = estimateRemaining({
      grade: "4",
      lcs: [{ id: "new", posterior: prior() }],
      paceMinutes: 8,
      seed: "s",
    });
    const fast = estimateRemaining({
      grade: "4",
      lcs: [{ id: "new", posterior: prior() }],
      paceMinutes: 2,
      seed: "s",
    });
    assert.ok(slow.p50 >= fast.p50);
    assert.ok(itemsToMastery(prior(), 3) > 0);
  });

  it("plans minutes from P60 and flags an unrealistic deadline", () => {
    const ok = planMinutesPerDay({ remainingP60: 100, daysLeft: 20, gradeBand: "6-8" });
    assert.equal(ok.feasible, "ok");
    const hard = planMinutesPerDay({ remainingP60: 2000, daysLeft: 5, gradeBand: "3-5" });
    assert.equal(hard.feasible, "not_feasible");
  });

  it("reads a CCSS cluster from a standard code", () => {
    assert.equal(clusterFromCode("8.EE.B.5"), "8.EE.B");
    assert.equal(clusterFromCode("nope"), null);
  });
});

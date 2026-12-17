import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTodayPlan } from "./today-plan.ts";
import { componentAlreadyRecorded } from "./mastery.ts";

const now = new Date("2026-12-17T00:00:00Z");

describe("F1 today plan", () => {
  it("keeps at most 3 items and puts the foundation first", () => {
    const plan = buildTodayPlan({
      now,
      foundationLcId: "root",
      candidates: [
        { lcId: "a", state: "gap", due: true, score: 3 },
        { lcId: "b", state: "learning", due: true, score: 2 },
        { lcId: "c", state: "mastered", due: true, score: 1 },
        { lcId: "d", state: "gap", due: true, score: 4 },
      ],
    });
    assert.equal(plan.items.length, 3);
    assert.equal(plan.items[0].lcId, "root");
    assert.equal(plan.items[0].kind, "foundation");
    assert.equal(new Set(plan.items.map((i) => i.lcId)).size, 3);
  });

  it("boosts a goal-path skill without dropping the due queue entirely", () => {
    const plan = buildTodayPlan({
      now,
      candidates: [
        { lcId: "due", state: "gap", due: true, score: 1 },
        { lcId: "goal", state: "learning", due: false, score: 0 },
      ],
      goalLcIds: ["goal"],
    });
    assert.ok(plan.items.some((i) => i.lcId === "goal" && i.kind === "goal"));
    assert.ok(plan.items.some((i) => i.lcId === "due"));
  });

  it("labels a restart after 14 idle days and an empty pack when nothing is due", () => {
    const idle = buildTodayPlan({
      now,
      lastPracticedAt: { a: "2026-11-01T00:00:00Z" },
      candidates: [{ lcId: "a", state: "mastered", due: true, score: 1 }],
    });
    assert.equal(idle.restart, true);
    assert.match(idle.items[0].reason, /Khởi động lại/);

    const empty = buildTodayPlan({ now, candidates: [] });
    assert.equal(empty.items.length, 0);
    assert.equal(empty.emptyNote, "Hôm nay không có gì đến hạn.");
  });

  it("marks a skill that already has a counted submission for refresh", () => {
    assert.equal(
      componentAlreadyRecorded({ "lc-1:abcd": { at: "t" } }, "lc-1"),
      true,
    );
    assert.equal(componentAlreadyRecorded({ "other:abcd": { at: "t" } }, "lc-1"), false);
    const plan = buildTodayPlan({
      now,
      recordedLcIds: ["a"],
      candidates: [{ lcId: "a", state: "gap", due: true, score: 1 }],
    });
    assert.equal(plan.items[0].needsRefresh, true);
  });
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BetaParams } from "./lc-mastery";
import { applyPracticeResult, suggestNextSkill } from "./practice-loop";
import { DAY_MS } from "./practice-schedule";

const NOW = new Date("2026-12-04T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY_MS).toISOString();
const P = (c: number, w: number): BetaParams => ({ alpha: 1 + c, beta: 1 + w });
const items = (...r: boolean[]) => r.map((correct) => ({ correct }));

describe("applyPracticeResult", () => {
  test("gap -> mastered after a perfect set; input map not mutated", () => {
    const before = new Map([["a", P(0, 2)]]);
    const { posteriors, update } = applyPracticeResult({
      posteriors: before,
      lcId: "a",
      items: items(true, true, true, true, true, true, true),
    });
    assert.equal(update.before.state, "gap");
    assert.equal(update.after.state, "mastered");
    assert.equal(update.transition, "improved");
    assert.equal(update.stateChanged, true);
    assert.deepEqual(before.get("a"), P(0, 2));
    assert.equal(posteriors.get("a")!.alpha, 8);
  });

  test("new LC starts from prior; all wrong -> gap, declined/insufficient transition is state-based", () => {
    const { update } = applyPracticeResult({
      posteriors: new Map(),
      lcId: "x",
      items: items(false, false),
    });
    assert.equal(update.before.state, "insufficient");
    assert.equal(update.after.state, "gap");
    assert.equal(update.transition, "improved"); // gap (rank 1) > insufficient (rank 0): now has real evidence
  });

  test("same state, mean down -> declined", () => {
    const { update } = applyPracticeResult({
      posteriors: new Map([["a", P(5, 3)]]),
      lcId: "a",
      items: items(false),
    });
    assert.equal(update.before.state, "learning");
    assert.equal(update.after.state, "learning");
    assert.equal(update.transition, "declined");
    assert.equal(update.stateChanged, false);
  });

  test("empty items -> unchanged", () => {
    const { update } = applyPracticeResult({ posteriors: new Map([["a", P(1, 1)]]), lcId: "a", items: [] });
    assert.equal(update.transition, "unchanged");
  });
});

describe("suggestNextSkill", () => {
  test("map update -> next skill is the weakest due LC, not the one just practiced", () => {
    const start = new Map<string, BetaParams>([
      ["practiced", P(0, 3)],
      ["other-gap", P(0, 4)],
      ["learn", P(3, 3)],
    ]);
    const { posteriors } = applyPracticeResult({
      posteriors: start,
      lcId: "practiced",
      items: items(true, true, true, true, true, true),
    });
    const next = suggestNextSkill({
      posteriors,
      justPracticed: "practiced",
      lastPracticedAt: { "other-gap": ago(3), learn: ago(6), practiced: ago(0) },
      now: NOW,
    });
    assert.equal(next?.lcId, "other-gap");
    assert.equal(next?.reason, "gap_due");
    assert.equal(next?.state, "gap");
  });

  test("a due root-gap prerequisite beats the queue", () => {
    const posteriors = new Map<string, BetaParams>([
      ["target", P(1, 3)],
      ["root", P(1, 3)],
      ["z-gap", P(0, 6)],
    ]);
    const next = suggestNextSkill({ posteriors, justPracticed: "target", rootGapLcIds: ["root"], now: NOW });
    assert.equal(next?.lcId, "root");
    assert.equal(next?.reason, "root_gap");
  });

  test("root gap that is already mastered is ignored; practiced LC is never its own root", () => {
    const posteriors = new Map<string, BetaParams>([
      ["target", P(0, 3)],
      ["root", P(6, 0)],
      ["other", P(0, 3)],
    ]);
    const next = suggestNextSkill({
      posteriors,
      justPracticed: "target",
      rootGapLcIds: ["root", "target"],
      now: NOW,
    });
    assert.equal(next?.lcId, "other");
  });

  test("only skill left and still a gap -> keep_going; mastered -> null", () => {
    const gap = new Map([["a", P(0, 3)]]);
    const k = suggestNextSkill({ posteriors: gap, justPracticed: "a", now: NOW });
    assert.equal(k?.reason, "keep_going");
    const done = new Map([["a", P(6, 0)]]);
    assert.equal(suggestNextSkill({ posteriors: done, justPracticed: "a", now: NOW }), null);
  });
});

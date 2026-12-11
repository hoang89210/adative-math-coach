import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BetaParams } from "./lc-mastery";
import {
  DAY_MS,
  posteriorUncertainty,
  reviewIntervalDays,
  scheduleLc,
  selectPracticeQueue,
} from "./practice-schedule";

const NOW = new Date("2026-12-04T00:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();
// helpers: correct/wrong evidence on top of Beta(1,1)
const P = (correct: number, wrong: number): BetaParams => ({ alpha: 1 + correct, beta: 1 + wrong });

describe("posteriorUncertainty / reviewIntervalDays", () => {
  test("uniform prior = 1, shrinks with evidence", () => {
    assert.ok(Math.abs(posteriorUncertainty(P(0, 0)) - 1) < 1e-9);
    assert.ok(posteriorUncertainty(P(8, 2)) < posteriorUncertainty(P(2, 1)));
    assert.ok(posteriorUncertainty(P(50, 50)) < 0.2);
  });

  test("gap returns sooner than learning, learning sooner than mastered", () => {
    const gap = reviewIntervalDays(P(0, 3)); // 0/3
    const learning = reviewIntervalDays(P(3, 3)); // 3/6 mean .5, n=6
    const mastered = reviewIntervalDays(P(5, 0)); // 5/5
    assert.ok(gap < learning, `${gap} < ${learning}`);
    assert.ok(learning < mastered, `${learning} < ${mastered}`);
    assert.ok(gap <= 0.5);
  });

  test("stronger and better-known posterior -> longer interval", () => {
    assert.ok(reviewIntervalDays(P(9, 1)) > reviewIntervalDays(P(3, 1)));
  });
});

describe("scheduleLc", () => {
  test("never practiced -> due now, no dueAt", () => {
    const s = scheduleLc({ posterior: P(0, 2), now: NOW });
    assert.equal(s.due, true);
    assert.equal(s.dueAt, null);
    assert.equal(s.elapsedDays, null);
  });

  test("gap practiced 1h ago is not due; 13h ago is due", () => {
    const fresh = scheduleLc({ posterior: P(0, 3), lastPracticedAt: ago(1 / 24), now: NOW });
    const old = scheduleLc({ posterior: P(0, 3), lastPracticedAt: ago(13 / 24), now: NOW });
    assert.equal(fresh.state, "gap");
    assert.equal(fresh.due, false);
    assert.equal(old.due, true);
    assert.ok(old.overdueRatio > fresh.overdueRatio);
  });

  test("mastered skill is not due after 2 days but due after 30", () => {
    const p = P(5, 0);
    assert.equal(scheduleLc({ posterior: p, lastPracticedAt: ago(2), now: NOW }).due, false);
    assert.equal(scheduleLc({ posterior: p, lastPracticedAt: ago(30), now: NOW }).due, true);
  });

  test("invalid timestamp is treated as never practiced; future timestamp clamps to 0", () => {
    assert.equal(scheduleLc({ posterior: P(1, 1), lastPracticedAt: "nope", now: NOW }).due, true);
    const f = scheduleLc({ posterior: P(1, 1), lastPracticedAt: ago(-3), now: NOW });
    assert.equal(f.elapsedDays, 0);
  });
});

describe("selectPracticeQueue", () => {
  const posteriors = new Map<string, BetaParams>([
    ["gap-a", P(0, 4)],
    ["learn-b", P(3, 3)],
    ["master-c", P(6, 0)],
    ["gap-d", P(1, 4)],
  ]);

  test("due gaps come before learning; mastered-not-due excluded", () => {
    const q = selectPracticeQueue({
      posteriors,
      lastPracticedAt: {
        "gap-a": ago(2),
        "learn-b": ago(5),
        "master-c": ago(1),
        "gap-d": ago(2),
      },
      now: NOW,
    });
    assert.deepEqual(
      q.map((c) => c.lcId),
      ["gap-a", "gap-d", "learn-b"],
    );
    assert.ok(q.every((c) => c.due));
    assert.equal(q[0].reason, "gap_due");
    assert.equal(q[2].reason, "learning_due");
  });

  test("a gap that was just practiced yields to an overdue learning skill", () => {
    const q = selectPracticeQueue({
      posteriors,
      lastPracticedAt: {
        "gap-a": ago(0.01),
        "gap-d": ago(0.01),
        "learn-b": ago(10),
        "master-c": ago(1),
      },
      now: NOW,
    });
    assert.deepEqual(q.map((c) => c.lcId), ["learn-b"]);
  });

  test("nothing due -> upcoming list (soonest first, no mastered)", () => {
    const q = selectPracticeQueue({
      posteriors,
      lastPracticedAt: {
        "gap-a": ago(0.1),
        "gap-d": ago(0.2),
        "learn-b": ago(0.1),
        "master-c": ago(0.1),
      },
      now: NOW,
    });
    assert.ok(q.length > 0);
    assert.ok(q.every((c) => !c.due && c.reason === "upcoming" && c.state !== "mastered"));
    assert.equal(q[0].lcId, "gap-d"); // practiced earliest + shortest interval
  });

  test("limit, exclude, deterministic tie-break by lcId", () => {
    const tie = new Map<string, BetaParams>([
      ["b", P(0, 3)],
      ["a", P(0, 3)],
      ["c", P(0, 3)],
    ]);
    const q = selectPracticeQueue({ posteriors: tie, now: NOW, limit: 2 });
    assert.deepEqual(q.map((c) => c.lcId), ["a", "b"]);
    const q2 = selectPracticeQueue({ posteriors: tie, now: NOW, exclude: ["a"] });
    assert.deepEqual(q2.map((c) => c.lcId), ["b", "c"]);
  });

  test("empty map -> empty queue", () => {
    assert.deepEqual(selectPracticeQueue({ posteriors: new Map(), now: NOW }), []);
  });
});

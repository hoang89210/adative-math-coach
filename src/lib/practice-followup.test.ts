import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getStandardIndex } from "./data/learning-components";
import type { BetaParams } from "./lc-mastery";
import { buildPracticeFollowUp, labeledPracticeQueue } from "./practice-followup";

const NOW = new Date("2026-12-04T00:00:00Z");
const P = (c: number, w: number): BetaParams => ({ alpha: 1 + c, beta: 1 + w });
const [lcA, lcB] = [...getStandardIndex().components.keys()].slice(0, 2);

describe("practice follow-up (real LC index)", () => {
  test("map update + labeled next skill after finishing a set", () => {
    const f = buildPracticeFollowUp({
      posteriorsBefore: new Map([
        [lcA, P(0, 3)],
        [lcB, P(0, 4)],
      ]),
      lastPracticedAt: { [lcB]: "2026-12-01T00:00:00Z" },
      lcId: lcA,
      items: Array(9).fill(true).map((correct) => ({ correct })),
      now: NOW,
    });
    assert.equal(f.update.lcId, lcA);
    assert.equal(f.update.before.state, "gap");
    assert.equal(f.update.after.state, "mastered");
    assert.equal(f.next?.lcId, lcB);
    assert.ok(f.next!.description.length > 0 && f.next!.description !== lcB);
  });

  test("labeledPracticeQueue returns descriptions and due flags", () => {
    const q = labeledPracticeQueue({ posteriors: new Map([[lcA, P(0, 3)]]), now: NOW });
    assert.equal(q.length, 1);
    assert.equal(q[0].due, true);
    assert.equal(q[0].reason, "gap_due");
    assert.notEqual(q[0].description, lcA);
  });
});

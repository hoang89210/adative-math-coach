import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampTimeEvent,
  isPaceSample,
  isTimeLoggingEnabled,
  MAX_ITEM_MS,
  type TimeEvent,
} from "./time-events.ts";

const UUID = "9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c";
const OTHER = "123e4567-e89b-42d3-a456-426614174000";

function base(overrides: Record<string, unknown> = {}) {
  return {
    clientEventId: UUID,
    surface: "practice",
    lcId: "8.EE.B.5",
    itemNo: 1,
    activeMs: 12_000,
    wallMs: 15_000,
    idleMs: 0,
    hiddenMs: 0,
    interactions: 4,
    outcome: "correct",
    usedHint: false,
    ...overrides,
  };
}

describe("clampTimeEvent (T1 server-side clamping)", () => {
  it("TM-C1: accepts a valid event unchanged", () => {
    const e = clampTimeEvent(base());
    assert.ok(e);
    assert.equal(e.clientEventId, UUID);
    assert.equal(e.activeMs, 12_000);
    assert.equal(e.outcome, "correct");
  });

  it("TM-C2: rejects a missing/invalid client id, surface or outcome", () => {
    assert.equal(clampTimeEvent({ ...base(), clientEventId: "nope" }), null);
    assert.equal(clampTimeEvent({ ...base(), surface: "unknown" }), null);
    assert.equal(clampTimeEvent({ ...base(), outcome: "perfect" }), null);
    assert.equal(clampTimeEvent([]), null);
  });

  it("TM-C3: never stores answer text, IP or user-agent", () => {
    const raw = base({ answer: "42", ip: "1.2.3.4", userAgent: "Mozilla/5.0" });
    const e = clampTimeEvent(raw) as TimeEvent;
    assert.ok(e);
    assert.deepEqual(Object.keys(e).sort(), [
      "activeMs", "clientEventId", "hiddenMs", "idleMs", "interactions",
      "itemNo", "itemRef", "lcId", "outcome", "surface", "usedHint", "wallMs",
    ].sort());
  });

  it("TM-C4: clamps negatives, NaN and over-30-minute values", () => {
    const e = clampTimeEvent(
      base({ activeMs: -5, wallMs: 99_999_999, idleMs: Number.NaN, interactions: -3 }),
    ) as TimeEvent;
    assert.equal(e.wallMs, MAX_ITEM_MS);
    assert.equal(e.activeMs, 0);
    assert.equal(e.idleMs, 0);
    assert.equal(e.interactions, 0);
  });

  it("TM-C5: active/idle/hidden can never exceed wall", () => {
    const e = clampTimeEvent(
      base({ activeMs: 50_000, wallMs: 10_000, idleMs: 40_000, hiddenMs: 9_000_000 }),
    ) as TimeEvent;
    assert.equal(e.wallMs, 10_000);
    assert.equal(e.activeMs, 10_000);
    assert.equal(e.idleMs, 10_000);
    assert.equal(e.hiddenMs, 10_000);
  });

  it("TM-C6: optional refs are sanitised", () => {
    const e = clampTimeEvent(
      base({ itemRef: OTHER, lcId: "  x ".repeat(50), itemNo: 5000 }),
    ) as TimeEvent;
    assert.equal(e.itemRef, OTHER);
    assert.equal(e.lcId?.length, 120);
    assert.equal(e.itemNo, null);
    const noRef = clampTimeEvent(base({ itemRef: "garbage" })) as TimeEvent;
    assert.equal(noRef.itemRef, null);
  });

  it("TM-C7: pace samples exclude guesses and non-answer outcomes", () => {
    const good = clampTimeEvent(base()) as TimeEvent;
    assert.equal(isPaceSample(good), true);
    assert.equal(isPaceSample(clampTimeEvent(base({ activeMs: 900 })) as TimeEvent), false);
    assert.equal(isPaceSample(clampTimeEvent(base({ outcome: "viewed" })) as TimeEvent), false);
    assert.equal(isPaceSample(clampTimeEvent(base({ lcId: "" })) as TimeEvent), false);
  });

  it("TM-C8: TIME_LOGGING is opt-in", () => {
    const prev = process.env.TIME_LOGGING;
    try {
      delete process.env.TIME_LOGGING;
      assert.equal(isTimeLoggingEnabled(), false);
      process.env.TIME_LOGGING = "off";
      assert.equal(isTimeLoggingEnabled(), false);
      process.env.TIME_LOGGING = "on";
      assert.equal(isTimeLoggingEnabled(), true);
      process.env.TIME_LOGGING = "1";
      assert.equal(isTimeLoggingEnabled(), true);
    } finally {
      if (prev === undefined) delete process.env.TIME_LOGGING;
      else process.env.TIME_LOGGING = prev;
    }
  });
});

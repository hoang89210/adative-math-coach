import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";

type Handler = (req: NextRequestT) => Promise<Response>;
let NextRequest: typeof NextRequestT;
let log: { POST: Handler };
const UUID = "9f8b7a6c-5d4e-4f3a-9b2c-1d0e2f3a4b5c";

function req(body: unknown) {
  return new NextRequest("http://localhost/api/time/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    clientEventId: UUID,
    surface: "practice",
    lcId: "8.EE.B.5",
    itemNo: 1,
    activeMs: 12_000,
    wallMs: 15_000,
    idleMs: 0,
    hiddenMs: 0,
    interactions: 3,
    outcome: "correct",
    usedHint: false,
    ...overrides,
  };
}

describe("POST /api/time/log (T1)", () => {
  const previous = process.env.TIME_LOGGING;

  before(async () => {
    NextRequest = (await import("next/server")).NextRequest;
    log = await import("../app/api/time/log/route");
  });

  after(() => {
    if (previous === undefined) delete process.env.TIME_LOGGING;
    else process.env.TIME_LOGGING = previous;
  });

  test("TL-1: TIME_LOGGING=off refuses the route entirely", async () => {
    process.env.TIME_LOGGING = "off";
    const res = await log.POST(req({ sessionId: UUID, events: [event()] }));
    assert.equal(res.status, 404);
    assert.doesNotMatch(await res.text(), /correct_answer|explanation|8\.EE/);
  });

  test("TL-2: no learner or session is rejected", async () => {
    process.env.TIME_LOGGING = "on";
    const res = await log.POST(req({ events: [event()] }));
    assert.equal(res.status, 401);
  });

  test("TL-3: a forged learner token is rejected", async () => {
    process.env.TIME_LOGGING = "on";
    const res = await log.POST(
      req({
        learnerId: UUID,
        learnerToken: "v1.1.bad",
        events: [event()],
      }),
    );
    assert.equal(res.status, 401);
  });

  test("TL-4: an anonymous session with valid events is accepted (204), no content echoed", async () => {
    process.env.TIME_LOGGING = "on";
    const res = await log.POST(
      req({
        sessionId: UUID,
        events: [event(), event({ clientEventId: "123e4567-e89b-42d3-a456-426614174000", itemNo: 2 })],
      }),
    );
    assert.equal(res.status, 204);
    assert.equal(await res.text(), "");
  });

  test("TL-5: too many events and empty batches are rejected without writing", async () => {
    process.env.TIME_LOGGING = "on";
    const many = await log.POST(
      req({ sessionId: UUID, events: Array.from({ length: 21 }, (_, i) => event({ itemNo: i + 1 })) }),
    );
    assert.equal(many.status, 413);
    const empty = await log.POST(req({ sessionId: UUID, events: [] }));
    assert.equal(empty.status, 400);
  });
});

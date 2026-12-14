import { NextRequest, NextResponse } from "next/server";
import { errorResponse, HttpError, readJsonBody } from "@/lib/api-errors";
import { isValidLearnerId } from "@/lib/lc-mastery-store";
import { verifyLearnerToken } from "@/lib/learner-token";
import { getClientIp, consumeRequestRateLimit } from "@/lib/pin-rate-limit";
import { recordTimeEvents } from "@/lib/time-store";
import {
  clampTimeEvent,
  isTimeLoggingEnabled,
  isValidId,
  MAX_EVENTS_PER_BATCH,
  MAX_LOG_BODY_BYTES,
  type TimeEvent,
} from "@/lib/time-events";

export const TIME_LOG_RATE_PER_IP = 600;
export const TIME_LOG_RATE_PER_LEARNER = 300;

/** POST /api/time/log — best-effort, idempotent, never carries answer text. */
export async function POST(request: NextRequest) {
  if (!isTimeLoggingEnabled()) {
    return NextResponse.json({ error: "Time logging is disabled" }, { status: 404 });
  }
  try {
    const body = (await readJsonBody(request, MAX_LOG_BODY_BYTES)) as {
      learnerId?: string;
      learnerToken?: string;
      sessionId?: string;
      events?: unknown[];
    };

    const learnerId = typeof body.learnerId === "string" ? body.learnerId.trim() : "";
    const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";

    let ownerKey: string;
    if (learnerId) {
      if (!isValidLearnerId(learnerId)) {
        return NextResponse.json({ error: "Invalid learner" }, { status: 401 });
      }
      const check = verifyLearnerToken(learnerId, body.learnerToken);
      if (!check.ok) {
        return NextResponse.json({ error: "Sign in to save study time." }, { status: 401 });
      }
      ownerKey = "time:learner:" + learnerId.toLowerCase();
    } else if (isValidId(sessionId)) {
      // Anonymous sessions may contribute population data only: the store
      // ignores learner pace when learnerId is absent.
      ownerKey = "time:session:" + sessionId.toLowerCase();
    } else {
      return NextResponse.json({ error: "A session or learner is required" }, { status: 401 });
    }

    const limit = await consumeRequestRateLimit([
      { key: "time:ip:" + getClientIp(request), max: TIME_LOG_RATE_PER_IP },
      { key: ownerKey, max: TIME_LOG_RATE_PER_LEARNER },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    if (!Array.isArray(body.events) || body.events.length === 0) {
      throw new HttpError(400, "events must be a non-empty array");
    }
    if (body.events.length > MAX_EVENTS_PER_BATCH) {
      throw new HttpError(413, "Too many events");
    }
    const events: TimeEvent[] = [];
    for (const raw of body.events) {
      const event = clampTimeEvent(raw);
      if (event) events.push(event);
    }
    if (events.length === 0) {
      throw new HttpError(400, "No valid events");
    }

    // Write failures are swallowed by the store: logging must never break
    // the learner's answering flow.
    await recordTimeEvents(events, {
      learnerId: learnerId ? learnerId.toLowerCase() : null,
      sessionId: sessionId ? sessionId.toLowerCase() : null,
    });
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}

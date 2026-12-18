import { NextRequest, NextResponse } from "next/server";
import { errorResponse, HttpError, readJsonBody } from "@/lib/api-errors";
import { planTowardGoal, resolveStandardCode } from "@/lib/goal-plan";
import { clearGoal, goalsEnabled, loadGoal, publicGoal, saveGoal } from "@/lib/goal-store";
import {
  hashParentPin,
  isParentPin,
  parentPinConfigured,
  parentPinMatches,
  verifyParentSetupToken,
} from "@/lib/parent-pin";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import { loadLearnerById } from "@/lib/learners";
import { verifyLearnerToken } from "@/lib/learner-token";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** POST /api/goals — one active standard + deadline. Blob mode is off. */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 4 * 1024)) as {
      action?: string;
      learnerId?: string;
      learnerToken?: string;
      standardCode?: string;
      deadline?: string;
      parentPin?: string;
      parentSetupToken?: string;
    };
    const learnerId = String(body.learnerId ?? "").trim();
    if (!isValidLearnerId(learnerId) || !verifyLearnerToken(learnerId, body.learnerToken).ok) {
      return NextResponse.json({ error: "Sign in to use goals." }, { status: 401 });
    }
    if (!goalsEnabled()) {
      return NextResponse.json(
        { error: "Goals are off until private storage is configured.", enabled: false },
        { status: 403 },
      );
    }
    const ip = getClientIp(request);
    const limit = await consumeRequestRateLimit([
      { key: "goal:ip:" + ip, max: 60 },
      { key: "goal:learner:" + learnerId.toLowerCase(), max: 30 },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    const existing = await loadGoal(learnerId);
    const pin = String(body.parentPin ?? "").trim();
    const changing = body.action === "set" || body.action === "clear";
    const touchesPin = Boolean(pin) || Boolean(changing && existing?.parentPinHash);

    if (touchesPin) {
      const pinLimit = await consumeRequestRateLimit([
        { key: "goalpin:ip:" + ip, max: 10 },
        { key: "goalpin:learner:" + learnerId.toLowerCase(), max: 5 },
      ]);
      if (pinLimit.limited) {
        return NextResponse.json(
          { error: "Too many PIN attempts. Please wait and try again." },
          { status: 429, headers: { "Retry-After": String(pinLimit.retryAfterSec) } },
        );
      }
      if (!parentPinConfigured()) {
        return NextResponse.json(
          { error: "Parent PIN is not configured on this server." },
          { status: 503 },
        );
      }
    }

    if (
      changing &&
      existing?.parentPinHash &&
      !parentPinMatches(learnerId, pin, existing.parentPinHash)
    ) {
      return NextResponse.json(
        { error: "A parent PIN is required to change this goal." },
        { status: 403 },
      );
    }

    if (body.action === "clear") {
      await clearGoal(learnerId);
      return NextResponse.json({ goal: null });
    }

    if (body.action !== "set") {
      return NextResponse.json({ enabled: true, goal: publicGoal(existing) });
    }

    // TD2: block a plain learner token from proactively setting a parent PIN first.
    if (pin && !existing?.parentPinHash) {
      if (!isParentPin(pin)) {
        throw new HttpError(400, "Parent PIN must be 4 to 6 digits.");
      }
      if (!verifyParentSetupToken(learnerId, body.parentSetupToken)) {
        return NextResponse.json(
          { error: "Parent setup verification is required to set a parent PIN." },
          { status: 403 },
        );
      }
    }

    const code = String(body.standardCode ?? "").trim();
    const deadline = String(body.deadline ?? "").trim();
    if (!code || !DATE_RE.test(deadline) || deadline < todayUtc()) {
      throw new HttpError(400, "A standard code and a deadline today or later are required.");
    }
    const learner = await loadLearnerById(learnerId);
    const jurisdiction = learner?.jurisdiction || "Multi-State";
    const resolved = resolveStandardCode(code, jurisdiction);
    if (!resolved.match) {
      return NextResponse.json(
        {
          error: "That standard code is not available for this jurisdiction.",
          suggestions: resolved.suggestions,
        },
        { status: 400 },
      );
    }
    const settingNewPin = !existing?.parentPinHash && isParentPin(pin);
    const saved = await saveGoal({
      learnerId,
      targetKind: "standard",
      targetId: resolved.match.id,
      targetCode: resolved.match.code,
      targetLabel: resolved.match.label,
      jurisdiction: resolved.match.jurisdiction,
      deadline,
      createdBy: settingNewPin || existing?.parentPinHash ? "parent" : existing?.createdBy ?? "student",
      parentPinHash: settingNewPin ? hashParentPin(learnerId, pin) : existing?.parentPinHash ?? null,
    });
    if (!saved) {
      return NextResponse.json({ error: "Could not save the goal. Try again." }, { status: 503 });
    }
    const loaded = await loadLcMastery(learnerId);
    const plan = planTowardGoal({
      standardId: resolved.match.id,
      deadline,
      posteriors: loaded.posteriors,
    });
    return NextResponse.json({ enabled: true, goal: publicGoal(await loadGoal(learnerId)), plan });
  } catch (err) {
    return errorResponse(err);
  }
}

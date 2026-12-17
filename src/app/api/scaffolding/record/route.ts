import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { verifyLearnerToken } from "@/lib/learner-token";
import { isValidLearnerId } from "@/lib/lc-mastery-store";
import { getStandardIndex } from "@/lib/data/learning-components";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";
import { loadStepAttempts, recordStepAttempt } from "@/lib/scaffold-store";
import { gradeScaffoldAnswer, type StepResult } from "@/lib/scaffolding";
import { openScaffoldKeys } from "@/lib/scaffold-key";

export const SCAFFOLD_MAX_STEP_ID = 12;
/** Per 15-minute window. A learner works through a handful of steps per sheet. */
export const SCAFFOLD_RATE_LIMIT_PER_LEARNER = 300;
export const SCAFFOLD_RATE_LIMIT_PER_IP = 600;

export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      action?: string;
      learnerId?: string;
      learnerToken?: string;
      componentId?: string;
      stepId?: number;
      stepKey?: string;
      answer?: string;
      usedHint?: boolean;
    };
    const learnerId = String(body.learnerId ?? "").trim();
    if (!isValidLearnerId(learnerId)) {
      return NextResponse.json({ error: "Sign in to save step history." }, { status: 401 });
    }
    const check = verifyLearnerToken(learnerId, body.learnerToken);
    if (!check.ok) {
      return NextResponse.json({ error: "Sign in to save step history." }, { status: 401 });
    }
    const limit = await consumeRequestRateLimit([
      { key: "scaffold:ip:" + getClientIp(request), max: SCAFFOLD_RATE_LIMIT_PER_IP },
      { key: "scaffold:learner:" + learnerId.toLowerCase(), max: SCAFFOLD_RATE_LIMIT_PER_LEARNER },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }
    const componentId = String(body.componentId ?? "").trim().slice(0, 80);
    if (!componentId || !getStandardIndex().components.has(componentId)) {
      return NextResponse.json({ error: "Unknown componentId" }, { status: 400 });
    }
    if (body.action === "history") {
      const attempts = await loadStepAttempts(learnerId, componentId);
      return NextResponse.json({ attempts });
    }
    const stepId = Number(body.stepId);
    if (!Number.isInteger(stepId) || stepId < 1 || stepId > SCAFFOLD_MAX_STEP_ID) {
      return NextResponse.json({ error: "stepId is required" }, { status: 400 });
    }
    // Bug 11: grade on the server with the sealed step key; a client-sent
    // `result` is ignored. No valid key -> nothing is recorded.
    const keys = openScaffoldKeys(body.stepKey);
    const step = keys?.steps.find((s) => s.id === stepId);
    if (!keys || !step || (keys.c && keys.c !== componentId)) {
      return NextResponse.json({ error: "Step key expired. Reload the study sheet." }, { status: 400 });
    }
    const answer = String(body.answer ?? "").slice(0, 200);
    const correct = gradeScaffoldAnswer(step.e, answer, keys.solution);
    const result: StepResult = correct ? "correct" : "wrong";
    await recordStepAttempt({
      learnerId,
      componentId,
      stepId,
      result,
      usedHint: Boolean(body.usedHint),
    });
    return NextResponse.json({ ok: true, correct });
  } catch (err) {
    return errorResponse(err);
  }
}

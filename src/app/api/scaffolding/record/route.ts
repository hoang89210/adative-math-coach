import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { verifyLearnerToken } from "@/lib/learner-token";
import { isValidLearnerId } from "@/lib/lc-mastery-store";
import { loadStepAttempts, recordStepAttempt } from "@/lib/scaffold-store";
import type { StepResult } from "@/lib/scaffolding";

export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      action?: string;
      learnerId?: string;
      learnerToken?: string;
      componentId?: string;
      stepId?: number;
      result?: string;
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
    const componentId = String(body.componentId ?? "").trim().slice(0, 80);
    if (!componentId) {
      return NextResponse.json({ error: "componentId is required" }, { status: 400 });
    }
    if (body.action === "history") {
      const attempts = await loadStepAttempts(learnerId, componentId);
      return NextResponse.json({ attempts });
    }
    const result = body.result === "correct" ? "correct" : body.result === "wrong" ? "wrong" : "";
    const stepId = Number(body.stepId);
    if (!result || !Number.isInteger(stepId)) {
      return NextResponse.json({ error: "stepId and result are required" }, { status: 400 });
    }
    await recordStepAttempt({
      learnerId,
      componentId,
      stepId,
      result: result as StepResult,
      usedHint: Boolean(body.usedHint),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}

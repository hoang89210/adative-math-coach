import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";
import { gradeScaffoldAnswer } from "@/lib/scaffolding";
import { openScaffoldKeys } from "@/lib/scaffold-key";

/** M4: server-side scaffold grading. The step's key is revealed only here, and only when correct. */
export const SCAFFOLD_CHECK_LIMIT_PER_IP = 120;

export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      stepKey?: string;
      stepId?: number;
      answer?: string;
    };
    const limit = await consumeRequestRateLimit([
      { key: "scaffold-check:ip:" + getClientIp(request), max: SCAFFOLD_CHECK_LIMIT_PER_IP },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many checks. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }
    const keys = openScaffoldKeys(body.stepKey);
    const step = keys?.steps.find((s) => s.id === Number(body.stepId));
    if (!keys || !step) {
      return NextResponse.json({ error: "Step key expired. Reload the study sheet." }, { status: 400 });
    }
    const answer = String(body.answer ?? "").slice(0, 200);
    const correct = gradeScaffoldAnswer(step.e, answer, keys.solution);
    return NextResponse.json({ correct, ...(correct ? { expected: step.e } : {}) });
  } catch (err) {
    return errorResponse(err);
  }
}

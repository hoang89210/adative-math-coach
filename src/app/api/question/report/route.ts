import { NextRequest, NextResponse } from "next/server";
import { errorResponse, HttpError, readJsonBody } from "@/lib/api-errors";
import { openAnswerKey } from "@/lib/answer-key";
import { dbEnabled, dbQuery } from "@/lib/db/client";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";

const REASONS = new Set(["wrong_answer", "unclear", "typo", "too_easy", "too_hard", "other"]);

/** Q4: report a served question. The bank id is taken from the server token, never the client. */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      answerKey?: string;
      questionId?: string;
      reason?: string;
    };
    const reason = String(body.reason ?? "");
    if (!REASONS.has(reason)) throw new HttpError(400, "Unknown report reason");
    const key = openAnswerKey(body.answerKey);
    if (!key.ok) throw new HttpError(400, "Question key expired");
    const item = key.payload.items.find((row) => row.id === body.questionId);
    if (!item?.b) throw new HttpError(400, "This question cannot be reported");
    const limit = await consumeRequestRateLimit([
      { key: "qreport:ip:" + getClientIp(request), max: 30 },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }
    if (dbEnabled()) {
      await dbQuery(
        `insert into amc_question_reports (item_id, reason) values ($1::uuid, $2)
         on conflict do nothing`,
        [item.b, reason],
      ).catch(() => undefined);
    }
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}

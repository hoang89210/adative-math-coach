import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { errorResponse, HttpError, readJsonBody } from "@/lib/api-errors";
import { openAnswerKey } from "@/lib/answer-key";
import { dbEnabled, dbQuery } from "@/lib/db/client";
import { isValidLearnerId } from "@/lib/lc-mastery-store";
import { verifyLearnerToken } from "@/lib/learner-token";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";
import { qbankMode } from "@/lib/qbank-flags";

const REASONS = new Set(["wrong_answer", "unclear", "typo", "too_easy", "too_hard", "other"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stableAnonSessionUuid(ip: string, answerKey: string): string {
  const hex = createHash("sha256").update(`qreport|${ip}|${answerKey}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Q4: report a served question. The bank id is taken from the server token, never the client. */
export async function POST(request: NextRequest) {
  if (qbankMode(request.headers) !== "on") {
    return NextResponse.json({ error: "Question reporting is off" }, { status: 404 });
  }
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      answerKey?: string;
      questionId?: string;
      reason?: string;
      learnerId?: string;
      learnerToken?: string;
      sessionId?: string;
    };
    const reason = String(body.reason ?? "").trim();
    if (!REASONS.has(reason)) throw new HttpError(400, "Unknown report reason");
    const key = openAnswerKey(body.answerKey);
    if (!key.ok) throw new HttpError(400, "Question key expired");
    const item = key.payload.items.find((row) => row.id === body.questionId);
    if (!item?.b) throw new HttpError(400, "This question cannot be reported");

    const ip = getClientIp(request);
    const limit = await consumeRequestRateLimit([
      { key: "qreport:ip:" + ip, max: 30 },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many requests. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    const rawLearner = String(body.learnerId ?? "").trim();
    const learnerId =
      isValidLearnerId(rawLearner) && verifyLearnerToken(rawLearner, body.learnerToken).ok
        ? rawLearner.toLowerCase()
        : null;
    const rawSession = String(body.sessionId ?? "").trim();
    const sessionId =
      !learnerId && UUID_RE.test(rawSession)
        ? rawSession.toLowerCase()
        : !learnerId
          ? stableAnonSessionUuid(ip, String(body.answerKey ?? ""))
          : null;

    if (dbEnabled()) {
      const inserted = await dbQuery<{ id: string }>(
        `insert into amc_question_reports (item_id, learner_id, session_id, reason)
         values ($1::uuid, $2::uuid, $3::uuid, $4)
         on conflict do nothing
         returning id`,
        [item.b, learnerId, sessionId, reason],
      ).catch(() => null);

      if (inserted && (inserted.rowCount ?? 0) > 0) {
        await dbQuery(
          `update amc_question_bank
              set reports_count = reports_count + 1,
                  status = case when reports_count + 1 >= 2 and status = 'verified' then 'retired' else status end,
                  retire_reason = case when reports_count + 1 >= 2 and retire_reason is null then 'reported' else retire_reason end,
                  retired_at = case when reports_count + 1 >= 2 and retired_at is null then now() else retired_at end,
                  updated_at = now()
            where id = $1::uuid`,
          [item.b],
        ).catch(() => undefined);
      }
    }
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}

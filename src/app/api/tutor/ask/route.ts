import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { askDeepTutor } from "@/lib/deeptutor-client";
import { verifyLearnerToken } from "@/lib/learner-token";
import { isValidLearnerId } from "@/lib/lc-mastery-store";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";
import { citationIsInSheet, tutorDocument, type TutorSheet } from "@/lib/tutor";

export const maxDuration = 60;

/** Per 15-minute window (shared amc_rate_limits). The tutor spends the owner's model key. */
export const TUTOR_RATE_LIMIT_PER_IP = 20;
export const TUTOR_RATE_LIMIT_PER_LEARNER = 20;

/**
 * Pythagoras does not answer this itself. It sends the sheet and question to
 * the DeepTutor service, whose agent uses the configured GPT-4o key.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 24 * 1024)) as {
      question?: string;
      sheet?: TutorSheet;
      learnerId?: string;
      learnerToken?: string;
    };
    // N4: signed-in learners only (same ownership proof as step history / mastery).
    const learnerId = String(body.learnerId ?? "").trim();
    if (!isValidLearnerId(learnerId) || !verifyLearnerToken(learnerId, body.learnerToken).ok) {
      return NextResponse.json(
        { error: "Đăng nhập bằng mã học sinh và PIN để hỏi thêm. Sign in with your learner code and PIN to ask the tutor.", code: "SIGN_IN_REQUIRED" },
        { status: 401 },
      );
    }
    const limit = await consumeRequestRateLimit([
      { key: "tutor:ip:" + getClientIp(request), max: TUTOR_RATE_LIMIT_PER_IP },
      { key: "tutor:learner:" + learnerId.toLowerCase(), max: TUTOR_RATE_LIMIT_PER_LEARNER },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many questions. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }
    const question = String(body.question ?? "").trim().slice(0, 500);
    const sheet = body.sheet;
    if (!question) {
      return NextResponse.json({ error: "question is required" }, { status: 400 });
    }
    if (!sheet?.title || !sheet.keyIdea) {
      return NextResponse.json({ error: "A study sheet is required" }, { status: 400 });
    }

    const turned = await askDeepTutor(question, sheet);
    if (!turned.ok) {
      return NextResponse.json(
        { error: turned.error, code: turned.code },
        { status: turned.status },
      );
    }

    const document = tutorDocument(sheet);
    const quoted = turned.answer.match(/"([^"]{12,})"|“([^”]{12,})”/);
    const citation = (quoted?.[1] || quoted?.[2] || "").trim();
    if (!citationIsInSheet(document, citation)) {
      return NextResponse.json({
        answer: "Could not cite the study sheet.",
        citation: null,
        cited: false,
      });
    }
    return NextResponse.json({
      answer: turned.answer.slice(0, 2000),
      citation,
      cited: true,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

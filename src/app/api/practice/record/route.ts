import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { gradeAnswer } from "@/lib/answer-match";
import { masteryMean } from "@/lib/lc-mastery";
import { chosenOptionIndex, recordBankAttempts, type BankAttemptRecord } from "@/lib/qbank-stats";
import { getStandardIndex } from "@/lib/data/learning-components";
import { verifyLearnerToken } from "@/lib/learner-token";
import { deltasFromObservations } from "@/lib/lc-mastery";
import { isValidLearnerId, loadLcMastery, recordLcEvidence } from "@/lib/lc-mastery-store";
import { loadLearnerById } from "@/lib/learners";
import { hintsForWrongAnswers } from "@/lib/practice-misconceptions";
import { type PracticeFollowUp, buildPracticeFollowUp } from "@/lib/practice-followup";
import { evidenceWriteFailedResponse } from "@/lib/practice-evidence";
import { isPlaceholderQuiz } from "@/lib/practice-questions";
import { logError } from "@/lib/log-safe";
import {
  claimQuizSubmission,
  getCachedQuiz,
  isValidSessionRef,
  releaseQuizSubmission,
  resolveSessionId,
} from "@/lib/mastery";
import { getClientIp, consumeRequestRateLimit } from "@/lib/pin-rate-limit";

export const maxDuration = 30;

/**
 * Grade a cached practice quiz and, when the learner token is valid, write
 * one unit of LC evidence per answered item. Answers are checked against the
 * quiz stored on the session — the client cannot invent correct answers.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 16 * 1024)) as {
      sessionId?: string;
      componentId?: string;
      learnerId?: string;
      learnerToken?: string;
      answers?: Array<{ questionId?: string; answer?: string }>;
    };
    const rawSession = String(body.sessionId ?? "").trim();
    const componentId = String(body.componentId ?? "").trim().slice(0, 80);
    const answers = Array.isArray(body.answers) ? body.answers.slice(0, 8) : [];
    if (!rawSession || !componentId || answers.length === 0) {
      return NextResponse.json(
        { error: "sessionId, componentId, and answers are required" },
        { status: 400 },
      );
    }
    if (!isValidSessionRef(rawSession)) {
      return NextResponse.json({ error: "session not found" }, { status: 400 });
    }
    if (!getStandardIndex().components.has(componentId)) {
      return NextResponse.json({ error: "unknown skill" }, { status: 400 });
    }

    const ip = getClientIp(request);
    const limit = await consumeRequestRateLimit([
      { key: `practice:ip:${ip}`, max: 40 },
    ]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many practice checks. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    const sessionId = await resolveSessionId(rawSession);
    if (!sessionId) {
      return NextResponse.json({ error: "session not found" }, { status: 404 });
    }
    const cached = await getCachedQuiz(sessionId, componentId);
    if (!cached?.questions?.length) {
      return NextResponse.json(
        { error: "Generate the practice quiz first" },
        { status: 400 },
      );
    }

    // C2: legacy cached placeholder quizzes (fabricated items) are never graded
    // and never produce mastery evidence.
    if (isPlaceholderQuiz(cached.questions)) {
      return NextResponse.json(
        { error: "This practice quiz is outdated. Generate a new one.", code: "QUIZ_PLACEHOLDER", retryable: true },
        { status: 409 },
      );
    }

    const byId = new Map(cached.questions.map((q) => [q.id, q]));
    const gradedItems = answers.flatMap((row) => {
      const q = byId.get(String(row.questionId ?? ""));
      if (!q) return [];
      const given = String(row.answer ?? "");
      return [
        {
          id: q.id,
          // shared grader: option text/letter for multiple choice, equivalent forms otherwise
          correct: gradeAnswer(q, given),
          correct_answer: q.correct_answer,
          explanation: q.explanation ?? "",
        },
      ];
    });
    if (gradedItems.length === 0) {
      return NextResponse.json({ error: "no matching questions" }, { status: 400 });
    }
    // H1: blank answers are not evidence; nothing answered -> reject.
    const answeredIds = new Set(
      answers
        .filter((r) => String(r.answer ?? "").trim() !== "")
        .map((r) => String(r.questionId ?? "")),
    );
    const evidenceItems = gradedItems.filter((item) => answeredIds.has(item.id));
    if (evidenceItems.length === 0) {
      return NextResponse.json(
        { error: "No answers were submitted — answer at least one question.", code: "NO_ANSWERS" },
        { status: 400 },
      );
    }
    const correct = gradedItems.filter((item) => item.correct).length;
    const graded = gradedItems.length;

    let recorded = false;
    let alreadyRecorded = false;
    let followUp: PracticeFollowUp | null = null;
    let priorMeanBefore: number | null = null;
    const learnerId = String(body.learnerId ?? "").trim();
    if (learnerId) {
      if (!isValidLearnerId(learnerId)) {
        return NextResponse.json({ error: "invalid learnerId" }, { status: 400 });
      }
      const check = verifyLearnerToken(learnerId, body.learnerToken);
      if (!check.ok) {
        return NextResponse.json(
          { error: "Please sign in again with your learner code and PIN.", reason: check.reason },
          { status: 401 },
        );
      }
      const learnerLimit = await consumeRequestRateLimit([
        { key: `practice:learner:${learnerId.toLowerCase()}`, max: 20 },
      ]);
      if (learnerLimit.limited) {
        return NextResponse.json(
          { error: "Too many practice checks. Please wait and try again." },
          { status: 429, headers: { "Retry-After": String(learnerLimit.retryAfterSec) } },
        );
      }
      // Bug 4: the key is revealed after the first submission, so only that
      // submission of this quiz writes evidence. Re-submissions are graded
      // only. The claim is atomic (concurrent submits: one wins).
      const firstSubmission = await claimQuizSubmission(sessionId, componentId, cached.questions);
      // Snapshot BEFORE the write so the map update is computed deterministically.
      let before: Awaited<ReturnType<typeof loadLcMastery>> | null = null;
      if (!firstSubmission) {
        alreadyRecorded = true;
      } else {
        try {
          before = await loadLcMastery(learnerId);
          const prevPost = before.posteriors.get(componentId);
          if (prevPost) priorMeanBefore = masteryMean(prevPost);
        } catch (err) {
          logError("practice: pre-write mastery load failed", err);
        }
        try {
          await recordLcEvidence(
            learnerId,
            deltasFromObservations(
              evidenceItems.map((item) => ({
                lcIds: [componentId],
                correct: item.correct,
              })),
            ),
          );
          recorded = true;
        } catch (err) {
          logError("practice evidence write failed", err);
          // nothing was recorded: free the claim so a retry still counts
          await releaseQuizSubmission(sessionId, componentId, cached.questions).catch((e) =>
            logError("practice: claim release failed", e),
          );
          return evidenceWriteFailedResponse(err, { correct, total: graded });
        }
      }
      if (recorded && before) {
        try {
          const learner = await loadLearnerById(learnerId).catch(() => null);
          followUp = buildPracticeFollowUp({
            posteriorsBefore: before.posteriors,
            lastPracticedAt: before.updatedAt,
            lcId: componentId,
            items: evidenceItems,
            jurisdiction: learner?.jurisdiction,
            grade: learner?.currentGrade,
          });
        } catch (err) {
          logError("practice follow-up failed", err);
        }
      }
    }

    const priorMeanForLc = priorMeanBefore;
    const givenById = new Map(
      (body.answers ?? []).map((r) => [String(r.questionId ?? ""), String(r.answer ?? "")]),
    );
    const bankAttempts: BankAttemptRecord[] = [];
    for (const item of gradedItems) {
      const q = byId.get(item.id);
      if (!q?.bankId) continue;
      const given = givenById.get(item.id) ?? "";
      const answered = given.trim() !== "";
      bankAttempts.push({
        itemId: q.bankId,
        learnerId: learnerId || null,
        sessionId,
        lcId: componentId,
        surface: "practice",
        answered,
        correct: answered ? item.correct : null,
        chosenIdx: chosenOptionIndex(q.options, given),
        priorMean: priorMeanForLc,
      });
    }
    if (bankAttempts.length) {
      await recordBankAttempts(bankAttempts).catch(() => undefined);
    }

    const hints = hintsForWrongAnswers(
      cached.questions,
      gradedItems.filter((i) => !i.correct).map((i) => i.id),
    );

    return NextResponse.json({
      correct,
      total: graded,
      recorded,
      // true when this quiz was already submitted: graded, but no new evidence
      ...(alreadyRecorded ? { alreadyRecorded: true } : {}),
      // M4: the key is revealed only here, only for questions the learner answered.
      results: gradedItems
        .filter((item) => answeredIds.has(item.id))
        .map((item) => ({
          questionId: item.id,
          correct: item.correct,
          correct_answer: item.correct_answer,
          explanation: item.explanation,
        })),
      misconceptions: hints,
      mastery: followUp?.update ?? null,
      next: followUp?.next ?? null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

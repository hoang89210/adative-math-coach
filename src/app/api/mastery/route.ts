import { NextRequest, NextResponse } from "next/server";
import { HttpError, errorResponse, readJsonBody } from "@/lib/api-errors";
import { loadLearnerById } from "@/lib/learners";
import { posteriorsFromTallies, type BetaParams } from "@/lib/lc-mastery";
import { buildLcMasteryReport } from "@/lib/lc-mastery-report";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import { isDbTimeoutError } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import { verifyLearnerToken } from "@/lib/learner-token";
import { logEvent } from "@/lib/events";
import { labeledPracticeQueue, lcDescription } from "@/lib/practice-followup";
import { buildTodayPlan } from "@/lib/today-plan";
import { planTowardGoal } from "@/lib/goal-plan";
import { loadGoal, publicGoal } from "@/lib/goal-store";
import { selectPracticeQueue } from "@/lib/practice-schedule";
import { isValidSessionRef, loadMastery, resolveSessionId } from "@/lib/mastery";

export const maxDuration = 30;

/**
 * POST /api/mastery
 *   { learnerId, learnerToken } -> learner's cumulative LC mastery (/progress);
 *                               token from /api/learners create/login
 *   { sessionId | code }     -> mastery for that session only (/results,
 *                               /teacher): the session's own diagnostic
 *                               evidence, never the learner's cumulative
 *                               posteriors (those need learnerToken).
 * POST (not GET) so learnerId never lands in URLs / access logs.
 * Statistics only (Beta posteriors); never calls an LLM or evaluator.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      learnerId?: unknown;
      learnerToken?: unknown;
      sessionId?: unknown;
      code?: unknown;
      jurisdiction?: unknown;
    };
    let jurisdiction =
      typeof body.jurisdiction === "string" ? body.jurisdiction.trim().slice(0, 60) : undefined;

    let posteriors = new Map<string, BetaParams>();
    let mode: "learner" | "session" = "learner";
    let store: "db" | "memory" | "session" = "session";
    let sessionId: string | null = null;
    let grade: string | undefined;
    let lastPracticedAt: Record<string, string> = {};

    if (body.learnerId !== undefined && body.learnerId !== null && body.learnerId !== "") {
      if (!isValidLearnerId(body.learnerId)) {
        return NextResponse.json({ error: "invalid learnerId" }, { status: 400 });
      }
      const learnerId = body.learnerId.trim();
      // a bare learnerId is not enough to read cumulative mastery
      const check = verifyLearnerToken(learnerId, body.learnerToken);
      if (!check.ok) {
        return NextResponse.json(
          {
            error: "Please sign in again with your learner code and PIN.",
            reason: check.reason,
          },
          { status: 401 },
        );
      }
      // loadLcMastery throws when a DB is configured but down -> 503
      const loaded = await loadLcMastery(learnerId);
      posteriors = loaded.posteriors;
      lastPracticedAt = loaded.updatedAt;
      store = loaded.source;
      // grade / jurisdiction steer the primary-standard choice
      try {
        const learner = await loadLearnerById(learnerId);
        grade = learner?.currentGrade;
        jurisdiction = jurisdiction || learner?.jurisdiction;
      } catch (err) {
        // a down DB should already have thrown from loadLcMastery; if the
        // profile lookup fails the same way, do not return a 200 with a
        // possibly wrong jurisdiction / grade.
        if (isDbTimeoutError(err)) throw err;
        logError("mastery: learner profile load failed", err);
      }
    } else {
      const raw = String(body.sessionId ?? body.code ?? "").trim().slice(0, 64);
      if (!raw) {
        return NextResponse.json({ error: "learnerId, sessionId or code is required" }, { status: 400 });
      }
      if (!isValidSessionRef(raw)) {
        return NextResponse.json(
          { error: "session not found — invalid code format (use the 8-character code or full session id)" },
          { status: 400 },
        );
      }
      // DB unavailable -> throws -> 503 + Retry-After (not a fake 404)
      sessionId = await resolveSessionId(raw);
      const session = sessionId ? await loadMastery(sessionId) : null;
      if (!session) {
        return NextResponse.json({ error: "session not found" }, { status: 404 });
      }
      jurisdiction = jurisdiction || session.jurisdiction;
      grade = session.grade;
      // Bug 7: an 8-character session code is shareable and guessable; it
      // shows THIS session's evidence only. The learner's cumulative
      // posteriors need the learner code + PIN (/progress -> learnerToken).
      posteriors = posteriorsFromTallies(session.result.byComponent);
      store = "session";
      mode = "session";
    }

    const report = buildLcMasteryReport(posteriors, jurisdiction, grade);
    const realPaths = report.rootGaps.filter((r) => r.dataSource === "real").length;
    const heuristicPaths = report.rootGaps.filter((r) => r.dataSource === "heuristic").length;
    if (realPaths + heuristicPaths > 0) {
      await logEvent({
        kind: "root_gap_source",
        sessionId,
        learnerId: body.learnerId && isValidLearnerId(body.learnerId) ? body.learnerId.trim() : null,
        grade,
        ok: true,
        meta: { realPaths, heuristicPaths },
      });
    }
    // Spaced practice queue from the same posteriors (+ last-practiced times
    // when the learner's rows are available; session-only data has none).
    const practiceQueue = labeledPracticeQueue({ posteriors, lastPracticedAt, limit: 5 });
    let todayPlan = null;
    let goal = null;
    if (mode === "learner" && body.learnerId && isValidLearnerId(body.learnerId)) {
      const stored = await loadGoal(body.learnerId.trim());
      const planned = stored
        ? planTowardGoal({
            standardId: stored.targetId,
            deadline: stored.deadline,
            posteriors,
          })
        : null;
      const foundation = report.rootGaps.find((gap) => gap.kind === "review" && gap.root?.lcId)?.root?.lcId ?? null;
      const candidates = selectPracticeQueue({
        posteriors,
        lastPracticedAt,
        limit: 8,
      }).map((c) => ({ lcId: c.lcId, state: c.state, due: c.due, score: c.score }));
      const built = buildTodayPlan({
        candidates,
        foundationLcId: foundation,
        goalLcIds: planned?.remainingLcIds,
        lastPracticedAt,
      });
      todayPlan = {
        ...built,
        items: built.items.map((item) => ({
          ...item,
          description: lcDescription(item.lcId),
        })),
      };
      goal = stored ? { ...publicGoal(stored), plan: planned } : null;
    }
    return NextResponse.json({
      mode,
      store,
      persisted: store === "db",
      sessionId,
      practiceQueue,
      todayPlan,
      goal,
      ...report,
    });
  } catch (err) {
    if (!(err instanceof HttpError)) logError("mastery report failed", err);
    return errorResponse(err, { fallbackMessage: "Mastery report failed" });
  }
}

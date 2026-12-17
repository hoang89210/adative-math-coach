import { NextRequest, NextResponse } from "next/server";
import { errorResponse, HttpError, readJsonBody } from "@/lib/api-errors";
import {
  assignPractice,
  assignmentsForLearner,
  createClass,
  exportForTeacher,
  joinClass,
  rosterForTeacher,
  saveFocusLesson,
} from "@/lib/classroom";
import { ClassroomSchemaError } from "@/lib/classroom-schema";
import { LlmContentError, generateTeacherLesson } from "@/lib/skills/lesson-plan";
import { LLM_CONTENT_FAILED_TEXT, llmFailureResponse } from "@/lib/llm-failure";
import { withLlmRequestKey } from "@/lib/llm";
import { estimateRemaining, ttmEnabled } from "@/lib/ttm";
import { getClientIp, consumeRequestRateLimit } from "@/lib/pin-rate-limit";

export const maxDuration = 60;

function fail(err: unknown) {
  if (err instanceof ClassroomSchemaError) {
    return errorResponse(new HttpError(503, err.message));
  }
  const message = err instanceof Error ? err.message : "Classroom request failed";
  if (/sign in|invalid learner|not found|too short|full|required|unknown skill/i.test(message)) {
    return errorResponse(new HttpError(400, message));
  }
  return errorResponse(err);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await readJsonBody(request, 32 * 1024)) as {
      action?: string;
      name?: string;
      gradeBand?: string;
      jurisdiction?: string;
      joinCode?: string;
      teacherCode?: string;
      learnerId?: string;
      learnerToken?: string;
      componentId?: string;
      skill?: string;
      note?: string;
    };
    const action = String(body.action ?? "").trim();
    const ip = getClientIp(request);
    const limit = await consumeRequestRateLimit([{ key: `class:ip:${ip}`, max: 30 }]);
    if (limit.limited) {
      return NextResponse.json(
        { error: "Too many classroom requests. Please wait." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    if (action === "create") {
      const created = await createClass({
        name: String(body.name ?? ""),
        gradeBand: body.gradeBand,
        jurisdiction: body.jurisdiction,
      });
      return NextResponse.json(created);
    }
    if (action === "join") {
      const joined = await joinClass({
        joinCode: String(body.joinCode ?? ""),
        learnerId: String(body.learnerId ?? ""),
        learnerToken: body.learnerToken,
      });
      return NextResponse.json(joined);
    }
    if (action === "roster" || action === "export") {
      const teacherCode = String(body.teacherCode ?? "");
      if (action === "export") {
        const markdown = await exportForTeacher(teacherCode);
        if (!markdown) return NextResponse.json({ error: "Class not found" }, { status: 404 });
        return NextResponse.json({ markdown });
      }
      const roster = await rosterForTeacher(teacherCode);
      if (!roster) return NextResponse.json({ error: "Class not found" }, { status: 404 });
      return NextResponse.json(roster);
    }
    if (action === "mine") {
      const mine = await assignmentsForLearner(String(body.learnerId ?? ""), body.learnerToken);
      return NextResponse.json(mine);
    }
    if (action === "assign") {
      const assigned = await assignPractice({
        teacherCode: String(body.teacherCode ?? ""),
        componentId: String(body.componentId ?? ""),
        skill: String(body.skill ?? ""),
        note: body.note,
      });
      if (!assigned) return NextResponse.json({ error: "Class not found" }, { status: 404 });
      return NextResponse.json({ assignment: assigned });
    }
    if (action === "focus-lesson") {
      const run = async () => {
        const roster = await rosterForTeacher(String(body.teacherCode ?? ""));
        if (!roster) return NextResponse.json({ error: "Class not found" }, { status: 404 });
        const top = roster.sharedGaps.find((g) => g.componentId) ?? roster.sharedGaps[0];
        if (!top) {
          return NextResponse.json(
            { error: "No shared gap yet. Students need a signed-in diagnostic first." },
            { status: 400 },
          );
        }
        const grade =
          roster.gradeBand === "K-2"
            ? "1"
            : roster.gradeBand === "6-8"
              ? "7"
              : roster.gradeBand === "9-12"
                ? "10"
                : "4";
        let lesson;
        try {
          lesson = await generateTeacherLesson({
            componentId: top.componentId || "class-focus",
            skill: top.label,
            grade,
            whyNow: `${top.count} student${top.count === 1 ? "" : "s"} share this foundation gap.`,
          });
        } catch (err) {
          // H3: never save/serve a template lesson as if it were AI-made.
          if (err instanceof LlmContentError) return llmFailureResponse(LLM_CONTENT_FAILED_TEXT, 502);
          throw err;
        }
        await saveFocusLesson({
          teacherCode: String(body.teacherCode ?? ""),
          componentId: top.componentId || "class-focus",
          skill: top.label,
          markdown: lesson.markdown,
        });
        return NextResponse.json({ skill: top.label, markdown: lesson.markdown });
      };
      // H3: always gated like every other LLM route (401 OPENAI_KEY_REQUIRED without a key).
      return withLlmRequestKey(request, run);
    }
    if (action === "pace") {
      if (!ttmEnabled()) return NextResponse.json({ error: "Time estimates are off" }, { status: 404 });
      const roster = await rosterForTeacher(String(body.teacherCode ?? ""));
      if (!roster) return NextResponse.json({ error: "Class not found" }, { status: 404 });
      const rows = roster.students.map((student) => ({
        learnerLabel: student.publicCode,
        gapCount: student.gapCount,
        remaining: estimateRemaining({
          grade: student.grade || "8",
          lcs: Array.from({ length: Math.max(1, student.gapCount) }, (_, i) => ({ id: `${student.publicCode}-${i}` })),
          seed: student.publicCode,
        }),
      }));
      return NextResponse.json({ rows });
    }
    return NextResponse.json({ error: "Unknown classroom action" }, { status: 400 });
  } catch (err) {
    return fail(err);
  }
}

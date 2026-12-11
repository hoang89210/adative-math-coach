import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";

export const maxDuration = 60;
import { callLlmJson, hasLlmKey, withLlmRequestKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";

import { cacheQuiz, loadMastery } from "@/lib/mastery";
import {
  resolvePriorityContext,
  resolveSkillLabel,
} from "@/lib/session-skill";
import type { PracticeQuestion } from "@/lib/types/quiz";

type LlmQuiz = {
  questions?: Array<{
    question?: string;
    type?: string;
    options?: string[];
    correct_answer?: string;
    explanation?: string;
  }>;
};

export async function POST(request: NextRequest) {
  return withLlmRequestKey(request, async () => {
  try {
    const body = (await readJsonBody(request)) as {
      sessionId?: string;
      componentId?: string;
      mode?: string;
      skill?: string;
    };

    const sessionId = String(body.sessionId ?? "").trim();
    const componentId = String(body.componentId ?? "").trim();
    if (!sessionId || !componentId) {
      return NextResponse.json(
        { error: "sessionId and componentId are required" },
        { status: 400 },
      );
    }

    const session = await loadMastery(sessionId);
    if (!session) {
      return NextResponse.json({ error: "session not found" }, { status: 404 });
    }

    const hinted = String(body.skill ?? "").trim().slice(0, 240);
    const resolved = resolveSkillLabel(session, componentId);
    const description = resolved === componentId && hinted ? hinted : resolved;
    const priority = resolvePriorityContext(session, componentId);
    if (!hasLlmKey()) {
      return NextResponse.json(
        { error: "A real quiz needs a model key. This app will not invent questions or answers." },
        { status: 503 },
      );
    }

    let questions: PracticeQuestion[] = [];
    try {
      const llm = await callLlmJson<LlmQuiz>({
          system: `You write a SHORT student-facing quick quiz for ONE math skill.
Audience: the student. Friendly wording. US grade-appropriate.
Return ONLY JSON:
{"questions":[{"question":"...","type":"multiple_choice","options":["A) ...","B) ...","C) ...","D) ..."],"correct_answer":"...","explanation":"1-2 sentences"}]}
Rules:
- Exactly 3 to 5 questions
- Prefer multiple_choice with 4 options
- correct_answer must match one option exactly
- No diagrams
- Keep numbers grade-appropriate
- This is a quick check, not a unit test`,
          user: JSON.stringify({
            grade: session.grade,
            componentId,
            skill: description,
            masteryLooksLike: priority?.masteryLooksLike ?? null,
            mode: body.mode ?? "quiz",
          }),
        });

        const parsed = (llm.questions ?? [])
          .map((q, i) => {
            const type =
              q.type === "short_answer" ? "short_answer" : "multiple_choice";
            return {
              id: `p${i + 1}`,
              question: String(q.question ?? "").trim(),
              type,
              options:
                type === "multiple_choice"
                  ? (q.options ?? []).map(String).slice(0, 4)
                  : undefined,
              correct_answer: String(q.correct_answer ?? "").trim(),
              target_component_id: componentId,
              explanation: String(q.explanation ?? "").trim(),
            } satisfies PracticeQuestion;
          })
          .filter((q) => q.question && q.correct_answer);

        if (parsed.length >= 3) questions = parsed.slice(0, 5);
    } catch (err) {
      logError("Quiz model failed", err);
      return NextResponse.json(
        { error: "The model did not return a quiz. No substitute questions were created." },
        { status: 503 },
      );
    }
    if (questions.length < 3) {
      return NextResponse.json(
        { error: "The model did not return enough real questions. No substitute questions were created." },
        { status: 503 },
      );
    }

    await cacheQuiz(sessionId, componentId, { description, questions });
    return NextResponse.json({
      sessionId,
      componentId,
      description,
      mode: "quiz",
      questions,
    });
  } catch (err) {
    return errorResponse(err);
  }
});
}

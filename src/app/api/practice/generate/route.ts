import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";

export const maxDuration = 60;
import { callLlmJson, currentLlmSource, hasLlmKey, withLlmRequestKey, setLlmCacheRefresh } from "@/lib/llm";
import { logError } from "@/lib/log-safe";
import {
  LLM_QUIZ_FAILED_TEXT,
  isNonRetryableLlmError,
  llmFailureResponse,
} from "@/lib/llm-failure";
import {
  MAX_PRACTICE_QUESTIONS,
  MIN_PRACTICE_QUESTIONS,
  parsePracticeQuestions,
} from "@/lib/practice-questions";
import { getMisconceptionsForComponent } from "@/lib/misconceptions";
import {
  pickPracticeMisconceptions,
  tagMisconceptionItems,
} from "@/lib/practice-misconceptions";

import { cacheQuiz, componentAlreadyRecorded, loadMastery } from "@/lib/mastery";
import { qbankMode } from "@/lib/qbank-flags";
import { ingestQuestions, reSolveBatch, serveDiagnosticFromBank, toRawQuestion } from "@/lib/qbank-serve";
import { mergeQuestionBatches } from "@/lib/question-quality";
import { scheduleAfterResponse } from "@/lib/after-response";
import { resolveSkillLabel } from "@/lib/session-skill";
import { getStandardIndex } from "@/lib/data/learning-components";
import { publicPracticeQuestion } from "@/lib/practice-questions";
import type { PracticeQuestion } from "@/lib/types/quiz";

type LlmQuiz = {
  questions?: Array<{
    question?: string;
    type?: string;
    options?: string[];
    correct_answer?: string;
    explanation?: string;
    misconception_id?: string;
  }>;
};

const QUIZ_SYSTEM_PROMPT = `You write a SHORT student-facing quick quiz for ONE math skill.
Audience: the student. Friendly wording. US grade-appropriate.
Return ONLY JSON:
{"questions":[{"question":"...","type":"multiple_choice","options":["A) ...","B) ...","C) ...","D) ..."],"check":"1-2 short solving steps","correct_answer":"...","explanation":"1-2 sentences"}]}
Rules:
- Exactly 3 to 5 questions
- Prefer multiple_choice with 4 options
- correct_answer must match one option exactly
- Before choosing "correct_answer", solve the problem in a short "check" field (1-2 brief steps, e.g. "check": "1/10 = 10/100; 10/100 + 3/100 = 13/100") placed BEFORE "correct_answer" in each question object; "correct_answer" must equal the result of "check"
- Multiple-choice options must all be different: never repeat a choice, and never include two choices that are mathematically equivalent (for example "1/2" and "5/10", or "0.5" and "1/2"). Exactly ONE option may be correct
- Never refer to a diagram, figure, graph, plot, chart, table, picture, or image that is not written out in the question text (never write "the box plot below", "the graph above", or "as shown"); describe any data in words or inline numbers instead
- Before writing correct_answer, solve the problem yourself step by step and check the arithmetic (for example 3/10 + 4/100 = 30/100 + 4/100 = 34/100); the explanation must show the same result
- No diagrams
- Keep numbers grade-appropriate
- This is a quick check, not a unit test
- If "targetMisconceptions" is non-empty, write one question per misconception (the LAST questions). Make the wrong options include the answer a student holding that misconception would choose, and set "misconception_id" to that misconception's id. Do not mention the misconception inside the question text.`;

export async function POST(request: NextRequest) {
  const qmode = qbankMode(request.headers);
  let body: {
    sessionId?: string;
    componentId?: string;
    mode?: string;
    skill?: string;
    refresh?: boolean;
  };
  try {
    body = (await readJsonBody(request)) as typeof body;
  } catch (err) {
    return errorResponse(err);
  }
  if (qmode === "on") {
    const served = await practiceFromBank(body);
    if (served) return served;
  }
  return withLlmRequestKey(request, async () => {
  try {
    setLlmCacheRefresh(body.refresh);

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
    // A counted submission of this skill would make the cached quiz a resubmit
    // (no new evidence). Force a fresh quiz so the next attempt can count.
    if (
      body.refresh ||
      componentAlreadyRecorded(session.artifacts?.quizSubmissions, componentId)
    ) {
      setLlmCacheRefresh(true);
    }

    const hinted = String(body.skill ?? "").trim().slice(0, 240);
    const resolved = resolveSkillLabel(session, componentId);
    // Bug 11: only real skills — catalog LCs (mastery map) or ids this
    // session already names (results / roadmap). A made-up id would spend an
    // LLM call and store a junk quiz on the session.
    if (resolved === componentId && !getStandardIndex().components.has(componentId)) {
      return NextResponse.json({ error: "unknown skill" }, { status: 400 });
    }
    const skillFromClient = resolved === componentId && Boolean(hinted);
    const description = skillFromClient ? hinted : resolved;
    // Known misconceptions for this skill (misconception-index): up to 2
    // items in the quiz target them.
    const misconceptions = pickPracticeMisconceptions(
      componentId,
      getMisconceptionsForComponent,
    );
    // C2: never fabricate. No key / LLM error / invalid or too-short output
    // -> 502/503 (retryable); nothing is cached, nothing can be graded.
    if (!hasLlmKey()) {
      return llmFailureResponse(LLM_QUIZ_FAILED_TEXT, 503);
    }
    const isUsable = (r: LlmQuiz) =>
      parsePracticeQuestions(r.questions, componentId).length >=
      MIN_PRACTICE_QUESTIONS;
    let parsed: ReturnType<typeof parsePracticeQuestions> = [];
    for (let attempt = 1; attempt <= 2 && parsed.length < MIN_PRACTICE_QUESTIONS; attempt++) {
      try {
        const llm = await callLlmJson<LlmQuiz>({
          // Shared cache only for catalog-only prompts: grade + skill + mode.
          // Never when the skill text came from the client (`body.skill`).
          cache: qmode !== "on" && resolved !== componentId,
          cacheIf: isUsable,
          system: QUIZ_SYSTEM_PROMPT,
          user: JSON.stringify({
            grade: session.grade,
            componentId,
            skill: description,
            targetMisconceptions: misconceptions,
            mode: body.mode ?? "quiz",
          }),
        });
        // P17-B2: top up with valid items from the previous attempt (max 2 attempts).
        parsed = mergeQuestionBatches(
          parsed,
          parsePracticeQuestions(llm.questions, componentId),
          "p",
          MAX_PRACTICE_QUESTIONS,
        );
        if (parsed.length < MIN_PRACTICE_QUESTIONS) {
          logError(
            "practice LLM output unusable",
            new Error(`usable questions: ${parsed.length} (attempt ${attempt})`),
          );
          setLlmCacheRefresh(true);
        }
      } catch (err) {
        logError("practice quiz LLM failed", err);
        if (isNonRetryableLlmError(err)) break;
        setLlmCacheRefresh(true);
      }
    }
    if (parsed.length < MIN_PRACTICE_QUESTIONS) {
      return llmFailureResponse(LLM_QUIZ_FAILED_TEXT, 502);
    }
    const questions: PracticeQuestion[] = tagMisconceptionItems(
      parsed.map((q) => ({
        id: q.id,
        question: q.question,
        type: q.type,
        options: q.options,
        correct_answer: q.correct_answer,
        target_component_id: q.target_component_id,
        explanation: q.explanation,
      })),
      misconceptions,
      parsed.map((q) => q.llmMisconceptionId),
    );

    if (qmode !== "off" && !skillFromClient) {
      // P17-B4: schedule after the response, kept alive by next/server after().
      await scheduleAfterResponse(async () => {
        await ingestQuestions(
          questions.map((q) =>
            toRawQuestion({
              kind: q.type === "short_answer" ? "short" : "mcq",
              lcId: q.target_component_id,
              grade: session.grade,
              question: q.question,
              options: q.options,
              answer: q.correct_answer,
              explanation: q.explanation,
              origin: "practice",
              genSource: currentLlmSource(),
            }),
          ),
          await reSolveBatch(questions),
        ).catch((err) => logError("qbank ingest failed", err));
      }, "qbank ingest");
    }
    await cacheQuiz(sessionId, componentId, { description, questions });
    return NextResponse.json({
      sessionId,
      componentId,
      description,
      mode: "quiz",
      // M4: the answer key stays on the server (cached quiz); /practice/record reveals it.
      questions: questions.map(publicPracticeQuestion),
      misconceptions,
    });
  } catch (err) {
    return errorResponse(err);
  }
});
}

async function practiceFromBank(body: { sessionId?: string; componentId?: string }) {
  const sessionId = String(body.sessionId ?? "").trim();
  const componentId = String(body.componentId ?? "").trim();
  if (!sessionId || !componentId) return null;
  const session = await loadMastery(sessionId);
  if (!session) return null;
  const served = await serveDiagnosticFromBank({
    lcIds: [componentId],
    components: [{ id: componentId, description: componentId }],
    grade: session.grade,
    seed: `${sessionId}:${componentId}`,
    min: MIN_PRACTICE_QUESTIONS,
  });
  if (!served) return null;
  const questions = served.questions.map((q, i) => ({ ...q, id: `p${i + 1}`, bankId: served.bankIds[q.id] }));
  const description = resolveSkillLabel(session, componentId);
  await cacheQuiz(sessionId, componentId, { description, questions });
  return NextResponse.json({
    sessionId,
    componentId,
    description,
    mode: "quiz",
    source: "bank",
    questions: questions.map(publicPracticeQuestion),
  });
}

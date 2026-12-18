import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";

export const maxDuration = 60;
import { callLlmJson, hasLlmKey, withLlmRequestKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";
import { LLM_CONTENT_FAILED_TEXT, llmFailureResponse } from "@/lib/llm-failure";

import {
  cacheStudySheet,
  getCachedStudySheet,
  loadMastery,
} from "@/lib/mastery";
import {
  resolvePriorityContext,
  resolveSkillLabel,
} from "@/lib/session-skill";
import { sealScaffoldKeys } from "@/lib/scaffold-key";
import { qbankMode } from "@/lib/qbank-flags";
import { partialSheetFromBank } from "@/lib/qbank-serve";
import { SCAFFOLD_STEP_RULES, takeModelSteps, withScaffoldSteps } from "@/lib/scaffolding";
import type { StudySheet } from "@/lib/types/quiz";

type LlmStudySheet = {
  title?: string;
  skillSummary?: string;
  keyIdea?: string;
  workedExample?: { problem?: string; solution?: string };
  commonMistakes?: string[];
  tryOnYourOwnTips?: string[];
  encouragement?: string;
  steps?: unknown;
};

export async function POST(request: NextRequest) {
  return withLlmRequestKey(request, async () => {
  try {
    const body = (await readJsonBody(request)) as {
      sessionId?: string;
      componentId?: string;
      refresh?: boolean;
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

    const skill = resolveSkillLabel(session, componentId);
    if (!body.refresh) {
      const cached = await getCachedStudySheet(sessionId, componentId);
      if (cached) {
        return NextResponse.json({
          sessionId,
          componentId,
          skill,
          sheet: sealScaffoldKeys(withScaffoldSteps(cached), Date.now(), componentId),
          cached: true,
        });
      }
    }

    const priority = resolvePriorityContext(session, componentId);
    // H2: never serve (or cache) a generic template as if it were the AI sheet.
    if (!hasLlmKey()) return llmFailureResponse(LLM_CONTENT_FAILED_TEXT, 503);
    let sheet: StudySheet | null = null;
    const blank: StudySheet = {
      title: "Study sheet: " + skill,
      skillSummary: "",
      keyIdea: "",
      workedExample: { problem: "", solution: "" },
      commonMistakes: [],
      tryOnYourOwnTips: [],
      encouragement: "",
    };

    {
      try {
        const llm = await callLlmJson<LlmStudySheet>({
          system: `You write a SHORT student-facing math study sheet for one skill.
Audience: the student (self-study), friendly and clear. US grade-appropriate.
NOT a full lesson plan. NOT a long worksheet pack.
Return ONLY JSON:
{
  "title": "...",
  "skillSummary": "1-2 sentences",
  "keyIdea": "2-4 sentences core idea",
  "workedExample": {"problem":"...","solution":"short step-by-step"},
  "commonMistakes": ["2-3 items"],
  "tryOnYourOwnTips": ["2-3 short tips, not a list of 20 problems"],
  "encouragement": "1 short sentence",
  "steps": [
    {"instruction":"what to do","hint":"a nudge that does not contain the answer","expected":"the result of that operation"}
  ]
}
Rules:
- No diagrams required
- Keep solution steps short
- Do not invent multi-day units or teacher scripts
- ${SCAFFOLD_STEP_RULES}`,
          user: JSON.stringify({
            grade: session.grade,
            componentId,
            skill,
            whyNow: priority?.whyNow ?? null,
            masteryLooksLike: priority?.masteryLooksLike ?? null,
            studyMoves: priority?.studyMoves ?? null,
          }),
        });

        const parsed: StudySheet = {
          title: String(llm.title ?? blank.title),
          skillSummary: String(llm.skillSummary ?? blank.skillSummary),
          keyIdea: String(llm.keyIdea ?? blank.keyIdea),
          workedExample: {
            problem: String(
              llm.workedExample?.problem ?? blank.workedExample.problem,
            ),
            solution: String(
              llm.workedExample?.solution ?? blank.workedExample.solution,
            ),
          },
          commonMistakes: (llm.commonMistakes ?? blank.commonMistakes)
            .map(String)
            .filter(Boolean)
            .slice(0, 4),
          tryOnYourOwnTips: (llm.tryOnYourOwnTips ?? blank.tryOnYourOwnTips)
            .map(String)
            .filter(Boolean)
            .slice(0, 4),
          encouragement: String(llm.encouragement ?? blank.encouragement),
          steps: takeModelSteps(
            String(llm.workedExample?.problem ?? blank.workedExample.problem),
            String(llm.workedExample?.solution ?? blank.workedExample.solution),
            llm.steps,
          ),
        };

        if (parsed.keyIdea.trim() && parsed.workedExample.problem.trim() && parsed.workedExample.solution.trim()) {
          sheet = parsed;
        }
      } catch (err) {
        logError("Study sheet LLM failed", err);
      }
    }

    if (!sheet) {
      const partial =
        qbankMode(request.headers) === "on"
          ? await partialSheetFromBank(componentId, skill)
          : null;
      if (!partial) return llmFailureResponse(LLM_CONTENT_FAILED_TEXT, 502);
      sheet = partial;
    }
    sheet = withScaffoldSteps(sheet);
    await cacheStudySheet(sessionId, componentId, sheet);
    return NextResponse.json({
      sessionId,
      componentId,
      skill,
      sheet: sealScaffoldKeys(sheet, Date.now(), componentId),
      cached: false,
    });
  } catch (err) {
    return errorResponse(err);
  }
});
}

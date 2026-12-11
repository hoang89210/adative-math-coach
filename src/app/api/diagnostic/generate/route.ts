import { NextRequest, NextResponse } from "next/server";
import { HttpError, errorResponse, readJsonBody } from "@/lib/api-errors";
import { sanitizeDbError } from "@/lib/sanitize-error";
import {
  diagnosticSeed,
  pickComponentsForDiagnostic,
  selectLearningComponentsByGrade,
} from "@/lib/data/learning-components";
import { resolveJurisdiction } from "@/lib/jurisdictions";
import { listJurisdictions } from "@/lib/standards/catalog";
import { logEvent } from "@/lib/events";
import { logError } from "@/lib/log-safe";
import {
  MIN_DIAGNOSTIC_QUESTIONS,
  parseDiagnosticQuestions,
} from "@/lib/diagnostic-questions";
import {
  LLM_QUESTIONS_FAILED_TEXT,
  isNonRetryableLlmError,
  llmFailureResponse,
} from "@/lib/llm-failure";

import { callLlmJson, hasLlmKey, withLlmRequestKey, setLlmCacheRefresh } from "@/lib/llm";
import {
  buildSystemPrompt,
  diagnosticUserContext,
} from "@/lib/prompts";
import { publicQuestion, sealAnswerKey } from "@/lib/answer-key";
import type { DiagnosticQuestion, DiagnosticTest } from "@/lib/types/quiz";

export const maxDuration = 60;

type GrokDiagnosticResponse = {
  questions?: Array<{
    question?: string;
    type?: string;
    options?: string[];
    correct_answer?: string;
    target_component_id?: string;
    explanation?: string;
  }>;
};

export async function POST(request: NextRequest) {
  return withLlmRequestKey(request, async () => {
  try {
    const body = (await readJsonBody(request)) as {
      grade?: string;
      jurisdiction?: string;
      refresh?: boolean;
    };
    setLlmCacheRefresh(body.refresh);
    const grade = String(body.grade ?? "").trim();
    if (!grade) {
      return NextResponse.json({ error: "grade is required" }, { status: 400 });
    }
    const resolved = resolveJurisdiction(body.jurisdiction, listJurisdictions());
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    const jurisdiction = resolved.value;

    const pack = await selectLearningComponentsByGrade(grade, jurisdiction);
    const all = pack.components;
    if (all.length < 5) {
      return NextResponse.json(
        {
          error: `Not enough learning components for grade ${grade} (found ${all.length})`,
        },
        { status: 404 },
      );
    }

    // Deterministic per grade + jurisdiction + week so the (cached) LLM
    // prompt repeats; rotates weekly for variety.
    const selected = pickComponentsForDiagnostic(
      all,
      7,
      jurisdiction,
      diagnosticSeed(grade, jurisdiction),
    );
    const componentPayload = selected.map((c) => ({
      id: c.id,
      description: c.description,
      standards: c.relatedStandards
        .slice(0, 2)
        .map((s) => s.code || s.description)
        .filter(Boolean),
    }));

    // C1: never fabricate. No key / LLM error / invalid or too-short output
    // -> 502/503 (retryable), nothing is cached, nothing is returned.
    if (!hasLlmKey()) {
      return llmFailureResponse(LLM_QUESTIONS_FAILED_TEXT, 503);
    }
    const selectedIds = selected.map((c) => c.id);
    const isUsable = (r: GrokDiagnosticResponse) =>
      parseDiagnosticQuestions(r.questions, selectedIds).length >=
      MIN_DIAGNOSTIC_QUESTIONS;
    let questions: DiagnosticQuestion[] = [];
    for (let attempt = 1; attempt <= 2 && questions.length < MIN_DIAGNOSTIC_QUESTIONS; attempt++) {
      try {
        const grok = await callLlmJson<GrokDiagnosticResponse>({
          cache: true,
          // only cache output that passes the same validation we serve
          cacheIf: isUsable,
          system: buildSystemPrompt(grade, "diagnostic", { jurisdiction }),
          user: JSON.stringify({
            grade,
            jurisdiction,
            ...diagnosticUserContext(grade),
            learning_components: componentPayload,
          }),
        });
        questions = parseDiagnosticQuestions(grok.questions, selectedIds);
        if (questions.length < MIN_DIAGNOSTIC_QUESTIONS) {
          logError(
            "diagnostic LLM output unusable",
            new Error(`usable questions: ${questions.length} (attempt ${attempt})`),
          );
          setLlmCacheRefresh(true); // a retry must not re-read a cached bad answer
        }
      } catch (err) {
        logError("diagnostic LLM failed", err);
        if (isNonRetryableLlmError(err)) break;
        setLlmCacheRefresh(true);
      }
    }
    if (questions.length < MIN_DIAGNOSTIC_QUESTIONS) {
      await logEvent({
        kind: "diagnostic_generate",
        grade,
        ok: false,
        message: "llm_unavailable",
      });
      return llmFailureResponse(LLM_QUESTIONS_FAILED_TEXT, 502);
    }

    // C3: the answer key never leaves the server in clear text.
    const test: DiagnosticTest = {
      grade,
      questions: questions.map(publicQuestion),
      answerKey: sealAnswerKey(grade, questions),
      components: selected.map((c) => ({
        id: c.id,
        description: c.description,
      })),
    };

    await logEvent({
      kind: "diagnostic_generate",
      grade,
      ok: true,
      meta: {
        questionCount: test.questions.length,
        jurisdiction,
        jurisdictionSupplemented: pack.supplemented,
      },
    });
    return NextResponse.json({
      ...test,
      jurisdiction,
      jurisdictionSupplemented: pack.supplemented,
      jurisdictionMatched: pack.matched,
    });
  } catch (err) {
    if (!(err instanceof HttpError)) {
      await logEvent({
        kind: "diagnostic_generate",
        ok: false,
        message: sanitizeDbError(err),
      });
    }
    return errorResponse(err);
  }
  });
}

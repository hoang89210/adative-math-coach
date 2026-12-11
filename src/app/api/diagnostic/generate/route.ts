import { NextRequest, NextResponse } from "next/server";
import { HttpError, errorResponse, readJsonBody } from "@/lib/api-errors";
import { sanitizeDbError } from "@/lib/sanitize-error";
import {
  pickComponentsForDiagnostic,
  selectLearningComponentsByGrade,
} from "@/lib/data/learning-components";
import { resolveJurisdiction } from "@/lib/jurisdictions";
import { listJurisdictions } from "@/lib/standards/catalog";
import { logEvent } from "@/lib/events";
import { logError } from "@/lib/log-safe";

import { callLlmJson, hasLlmKey, withLlmRequestKey } from "@/lib/llm";
import {
  buildSystemPrompt,
  diagnosticUserContext,
} from "@/lib/prompts";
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
    };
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

    const selected = pickComponentsForDiagnostic(all, 7, jurisdiction);
    const componentPayload = selected.map((c) => ({
      id: c.id,
      description: c.description,
      standards: c.relatedStandards
        .slice(0, 2)
        .map((s) => s.code || s.description)
        .filter(Boolean),
    }));

    if (!hasLlmKey()) {
      return NextResponse.json(
        { error: "A real diagnostic needs a model key. This app will not invent questions or answers." },
        { status: 503 },
      );
    }

    let questions: DiagnosticQuestion[] = [];
    try {
      const grok = await callLlmJson<GrokDiagnosticResponse>({
        system: buildSystemPrompt(grade, "diagnostic", { jurisdiction }),
        user: JSON.stringify({
          grade,
          jurisdiction,
          ...diagnosticUserContext(grade),
          learning_components: componentPayload,
        }),
      });

      questions = (grok.questions ?? [])
        .map((q, i) => {
          const target =
            q.target_component_id &&
            selected.some((c) => c.id === q.target_component_id)
              ? q.target_component_id
              : selected[i % selected.length].id;
          const type =
            q.type === "short_answer" ? "short_answer" : "multiple_choice";
          return {
            id: `q${i + 1}`,
            question: String(q.question ?? "").trim(),
            type,
            options:
              type === "multiple_choice"
                ? (q.options ?? []).map(String).slice(0, 4)
                : undefined,
            correct_answer: String(q.correct_answer ?? "").trim(),
            target_component_id: target,
            explanation: String(q.explanation ?? "").trim(),
          } satisfies DiagnosticQuestion;
        })
        .filter((q) => q.question && q.correct_answer);
    } catch (err) {
      logError("Diagnostic model failed", err);
      return NextResponse.json(
        { error: "The model did not return a diagnostic. No substitute questions were created." },
        { status: 503 },
      );
    }

    if (questions.length < 6) {
      return NextResponse.json(
        { error: "The model did not return enough real questions. No substitute questions were created." },
        { status: 503 },
      );
    }

    const test: DiagnosticTest = {
      grade,
      questions: questions.slice(0, 8),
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

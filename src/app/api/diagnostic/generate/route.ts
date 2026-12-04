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

import { callLlmJson, hasLlmKey, withLlmRequestKey, setLlmCacheRefresh } from "@/lib/llm";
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

function fallbackQuestions(
  grade: string,
  components: Array<{ id: string; description: string }>,
): DiagnosticQuestion[] {
  return components.map((c, i) => ({
    id: `q${i + 1}`,
    question: `Grade ${grade}: Show understanding of — ${c.description}`,
    type: "short_answer" as const,
    correct_answer: "See explanation",
    target_component_id: c.id,
    explanation: `This item targets: ${c.description}`,
  }));
}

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

    let questions: DiagnosticQuestion[] = [];

    if (hasLlmKey()) {
      try {
        const grok = await callLlmJson<GrokDiagnosticResponse>({
          cache: true,
          // never cache an answer we would throw away for the placeholder fallback
          cacheIf: (r) =>
            (r.questions ?? []).filter((q) => q.question && q.correct_answer)
              .length >= 6,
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
        logError("Grok diagnostic failed, using fallback", err);
        questions = fallbackQuestions(
          grade,
          selected.map((c) => ({ id: c.id, description: c.description })),
        );
      }
    } else {
      questions = fallbackQuestions(
        grade,
        selected.map((c) => ({ id: c.id, description: c.description })),
      );
    }

    if (questions.length < 6) {
      questions = fallbackQuestions(
        grade,
        selected.map((c) => ({ id: c.id, description: c.description })),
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

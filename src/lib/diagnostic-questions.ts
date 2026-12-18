import type { DiagnosticQuestion } from "@/lib/types/quiz";
import { questionQualityIssue } from "@/lib/question-quality";

/** A diagnostic needs at least this many usable questions, else it is a failure (never padded). */
export const MIN_DIAGNOSTIC_QUESTIONS = 6;
export const MAX_DIAGNOSTIC_QUESTIONS = 8;

export type RawDiagnosticQuestion = {
  question?: unknown;
  type?: unknown;
  options?: unknown;
  correct_answer?: unknown;
  target_component_id?: unknown;
  explanation?: unknown;
};

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Resolve an LLM answer key against its options. Returns the matching option
 * text (exact match, or a bare letter like "B" / "b)" mapped to that option),
 * or null when the key does not correspond to any option (invalid item).
 */
export function resolveOptionKey(correct: string, options: string[]): string | null {
  const c = norm(correct);
  if (!c) return null;
  const exact = options.find((o) => norm(o) === c);
  if (exact) return exact;
  const letter = /^([a-d])[.)]?$/.exec(c);
  if (letter) {
    const idx = letter[1].charCodeAt(0) - 97;
    if (idx < options.length) return options[idx];
  }
  return null;
}

/**
 * Turn the model output into validated questions. Drops items without text or
 * key and multiple-choice items whose key is not one of >= 2 options (M3).
 * Never invents content: callers must treat < MIN_DIAGNOSTIC_QUESTIONS as a failure.
 */
export function parseDiagnosticQuestions(
  raw: unknown,
  selectedIds: string[],
): DiagnosticQuestion[] {
  const list = Array.isArray(raw) ? (raw as RawDiagnosticQuestion[]) : [];
  const out: DiagnosticQuestion[] = [];
  list.forEach((q, i) => {
    if (!q || typeof q !== "object") return;
    const target =
      typeof q.target_component_id === "string" &&
      selectedIds.includes(q.target_component_id)
        ? q.target_component_id
        : selectedIds[i % selectedIds.length];
    const type = q.type === "short_answer" ? "short_answer" : "multiple_choice";
    const question = String(q.question ?? "").trim();
    let correct = String(q.correct_answer ?? "").trim();
    let options: string[] | undefined;
    if (type === "multiple_choice") {
      options = (Array.isArray(q.options) ? q.options : [])
        .filter((o) => typeof o === "string" || typeof o === "number")
        .map((o) => String(o).trim())
        .filter(Boolean)
        .slice(0, 4);
      if (options.length < 2) return;
      const resolved = resolveOptionKey(correct, options);
      if (!resolved) return;
      correct = resolved;
    }
    if (!question || !correct) return;
    // P13-B3: drop duplicate/equivalent MCQ choices and unseen-visual prompts.
    if (questionQualityIssue({ question, options, correct_answer: correct })) return;
    out.push({
      id: "",
      question,
      type,
      options,
      correct_answer: correct,
      target_component_id: target,
      explanation: String(q.explanation ?? "").trim(),
    });
  });
  return out
    .slice(0, MAX_DIAGNOSTIC_QUESTIONS)
    .map((q, i) => ({ ...q, id: `q${i + 1}` }));
}

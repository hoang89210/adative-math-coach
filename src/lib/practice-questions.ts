import { resolveOptionKey } from "@/lib/diagnostic-questions";
import { questionQualityIssue } from "@/lib/question-quality";
import { hasBannedString } from "@/lib/qbank-fingerprint";
import type { PracticeQuestion, PublicPracticeQuestion } from "@/lib/types/quiz";

/** A practice quiz needs at least this many valid items, else it is a failure (never padded). */
export const MIN_PRACTICE_QUESTIONS = 3;
export const MAX_PRACTICE_QUESTIONS = 5;

/** M4: what the browser may see before answering: no key, no explanation. */
export function publicPracticeQuestion(q: PracticeQuestion): PublicPracticeQuestion {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { correct_answer, explanation, bankId, ...rest } = q;
  void bankId;
  return rest;
}

export type RawPracticeQuestion = {
  question?: unknown;
  type?: unknown;
  options?: unknown;
  correct_answer?: unknown;
  explanation?: unknown;
  misconception_id?: unknown;
};

export type ParsedPracticeQuestion = PracticeQuestion & {
  llmMisconceptionId?: string;
};

/** Validate model output into practice items. Never invents content. */
export function parsePracticeQuestions(
  raw: unknown,
  componentId: string,
): ParsedPracticeQuestion[] {
  const list = Array.isArray(raw) ? (raw as RawPracticeQuestion[]) : [];
  const out: ParsedPracticeQuestion[] = [];
  for (const q of list) {
    if (!q || typeof q !== "object") continue;
    const type: PracticeQuestion["type"] =
      q.type === "short_answer" ? "short_answer" : "multiple_choice";
    const question = String(q.question ?? "").trim();
    let correct = String(q.correct_answer ?? "").trim();
    let options: string[] | undefined;
    if (type === "multiple_choice") {
      options = (Array.isArray(q.options) ? q.options : [])
        .filter((o) => typeof o === "string" || typeof o === "number")
        .map((o) => String(o).trim())
        .filter(Boolean)
        .slice(0, 4);
      if (options.length < 2) continue;
      const resolved = resolveOptionKey(correct, options);
      if (!resolved) continue;
      correct = resolved;
    }
    if (!question || !correct) continue;
    // P13-B3: drop duplicate/equivalent MCQ choices and unseen-visual prompts.
    if (questionQualityIssue({ question, options, correct_answer: correct })) continue;
    out.push({
      id: "",
      question,
      type,
      options,
      correct_answer: correct,
      target_component_id: componentId,
      explanation: String(q.explanation ?? "").trim(),
      llmMisconceptionId: q.misconception_id
        ? String(q.misconception_id)
        : undefined,
    });
  }
  return out
    .slice(0, MAX_PRACTICE_QUESTIONS)
    .map((q, i) => ({ ...q, id: `p${i + 1}` }));
}

/**
 * Legacy placeholder quizzes ("Quick check n … See explanation") were cached
 * by older builds. They must never be graded or turned into mastery evidence.
 * Uses the same banned-string list as the question-bank gate so the two checks
 * cannot drift apart.
 */
export function isPlaceholderQuiz(
  questions: Array<{ question?: string; correct_answer?: string }> | undefined,
): boolean {
  if (!questions?.length) return false;
  return questions.some((q) =>
    hasBannedString(`${q.question ?? ""} ${q.correct_answer ?? ""}`),
  );
}

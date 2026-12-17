import type { ScaffoldStep, StudySheet } from "@/lib/types/quiz";
import { answersEquivalent, parseNumber } from "@/lib/answer-match";

export type StepResult = "correct" | "wrong";

export type StepAttempt = {
  stepId: number;
  result: StepResult;
  usedHint: boolean;
};

const DELAY_SECONDS = 45;

function firstCheckable(text: string) {
  const fraction = text.match(/\d+\s*\/\s*\d+/);
  if (fraction) return fraction[0].replace(/\s/g, "");
  const number = text.match(/\d+(?:\.\d+)?/);
  if (number) return number[0];
  const line = text.split(/[.\n]/).map((s) => s.trim()).filter(Boolean).at(-1);
  return (line || "checked").slice(0, 40);
}

function bareNumber(value: string) {
  return /^\d+(?:\.\d+)?$/.test(value.trim());
}

export const SCAFFOLD_STEP_RULES = `If you write practice steps, each expected answer is the result of that step's operation.
Do not set expected to a number that only appears in the problem.
Factoring x^2 + 5x + 6: expected is (x+2)(x+3), not 5. Factor order does not matter.
Solving x + 5 = 11: expected is 6 or x = 6, not 5.
A hint must not contain the expected answer.`;

export function strayNumberExpected(problem: string, solution: string, expected: string) {
  const token = expected.trim();
  if (!bareNumber(token)) return false;
  if (!problem.includes(token)) return false;
  if (answersMatch(token, solution)) return false;
  if (firstCheckable(solution) === token) return false;
  return true;
}

export function takeModelSteps(
  problem: string,
  solution: string,
  raw: unknown,
): ScaffoldStep[] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined;
  const steps = raw.slice(0, 2).map((item, index) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    return {
      stepId: index + 1,
      instruction: String(row.instruction ?? "").trim(),
      hint: String(row.hint ?? "").trim(),
      expected: String(row.expected ?? "").trim(),
      delaySeconds: DELAY_SECONDS,
      source: "model" as const,
    };
  });
  const safe = steps.every((step) => {
    if (!step.instruction || !step.hint || !step.expected) return false;
    if (step.hint.toLowerCase().includes(step.expected.toLowerCase())) return false;
    return !strayNumberExpected(problem, solution, step.expected);
  });
  return safe ? steps : undefined;
}

/**
 * N2: scaffold steps exist only when the model produced them and they pass the
 * safety checks. There is NO heuristic fallback: an answer key derived from "the
 * first number in the solution" graded correct students as wrong. No valid steps
 * -> the sheet simply has no step-by-step section.
 */
export function withScaffoldSteps(sheet: StudySheet): StudySheet {
  // Already validated server-side and sealed (M4): keys are no longer in the browser.
  if (sheet.stepKey && (sheet.steps?.length ?? 0) >= 2) return sheet;
  const valid =
    Array.isArray(sheet.steps) &&
    sheet.steps.length >= 2 &&
    sheet.steps.every(
      (step) =>
        step.source === "model" &&
        step.instruction.trim() &&
        step.expected.trim() &&
        !step.hint.toLowerCase().includes(step.expected.toLowerCase()) &&
        !strayNumberExpected(sheet.workedExample.problem, sheet.workedExample.solution, step.expected),
    );
  if (valid) return sheet;
  const { steps, ...rest } = sheet;
  void steps;
  return rest;
}

/**
 * N3: equivalent forms (x=6 vs 6, 6.0 vs 6, 0.5 vs 1/2, swapped factors).
 * Shared with the diagnostic / practice graders (lib/answer-match). Western
 * number format: "1,200" = 1200, and "1,5" is not a number (never 15).
 */
export const numericValue = parseNumber;
export const answersMatch = answersEquivalent;

/** Accept the step answer, or the worked solution, including swapped factors. */
export function gradeScaffoldAnswer(expected: string, given: string, solution?: string) {
  // No answer typed, or no answer key -> nothing to grade.
  if (!given.trim() || !expected.trim()) return false;
  if (answersMatch(expected, given)) return true;
  if (solution && answersMatch(solution, given)) return true;
  return false;
}

export function isWeakAttempt(attempt: StepAttempt | undefined) {
  if (!attempt) return false;
  return attempt.result === "wrong" || attempt.usedHint;
}

/** Weak steps first. Untouched steps keep their original order after those. */
export function orderSteps(steps: ScaffoldStep[], attempts: StepAttempt[]) {
  const latest = new Map<number, StepAttempt>();
  for (const attempt of attempts) latest.set(attempt.stepId, attempt);
  return [...steps].sort((a, b) => {
    const aw = isWeakAttempt(latest.get(a.stepId)) ? 0 : 1;
    const bw = isWeakAttempt(latest.get(b.stepId)) ? 0 : 1;
    if (aw !== bw) return aw - bw;
    return a.stepId - b.stepId;
  });
}

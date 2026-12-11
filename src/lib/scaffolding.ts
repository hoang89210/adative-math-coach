import type { ScaffoldStep, StudySheet } from "@/lib/types/quiz";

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

function compact(text: string) {
  return text.toLowerCase().replace(/\s+/g, "");
}

function factorParts(text: string) {
  const parts = [...text.matchAll(/\(([^()]+)\)/g)].map((match) => compact(match[1]));
  return parts.length >= 2 ? parts.sort() : null;
}

function looksLikeFactorProblem(problem: string) {
  return /\bfactor\b/i.test(problem);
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

function hintFor(expected: string) {
  const hint = "Name only the first move. Do not copy the whole worked solution.";
  if (hint.toLowerCase().includes(expected.toLowerCase())) {
    return "Look at what the problem already gives you.";
  }
  return hint;
}

export function fallbackScaffoldSteps(sheet: Pick<StudySheet, "workedExample">): ScaffoldStep[] {
  if (looksLikeFactorProblem(sheet.workedExample.problem)) {
    const expected = sheet.workedExample.solution.trim();
    return [
      {
        stepId: 1,
        instruction: "Write the factored form. The order of the factors does not matter.",
        hint: "Find two numbers that add to the middle coefficient and multiply to the constant. Do not stop after naming only one of them.",
        expected,
        delaySeconds: DELAY_SECONDS,
        source: "fallback",
      },
      {
        stepId: 2,
        instruction: "Multiply the factors back together and write the expanded expression.",
        hint: "The expanded form should match the original expression.",
        expected: sheet.workedExample.problem.replace(/^factor the expression\s*/i, "").replace(/\.$/, "").trim(),
        delaySeconds: DELAY_SECONDS,
        source: "fallback",
      },
    ];
  }
  const second = firstCheckable(sheet.workedExample.solution);
  return [
    {
      stepId: 1,
      instruction: "Write the result of the operation. Do not copy a number just because it appears in the problem.",
      hint: hintFor(second),
      expected: second,
      delaySeconds: DELAY_SECONDS,
      source: "fallback",
    },
    {
      stepId: 2,
      instruction: "Do the first move only, then write that result.",
      hint: hintFor(second),
      expected: second,
      delaySeconds: DELAY_SECONDS,
      source: "fallback",
    },
  ];
}

export function withScaffoldSteps(sheet: StudySheet): StudySheet {
  const rebuilt = fallbackScaffoldSteps(sheet);
  if (!sheet.steps || sheet.steps.length < 2) return { ...sheet, steps: rebuilt };
  const unsafeStep = sheet.steps.some((step) =>
    strayNumberExpected(sheet.workedExample.problem, sheet.workedExample.solution, step.expected),
  );
  if (unsafeStep) return { ...sheet, steps: rebuilt };
  return sheet;
}

export function answersMatch(expected: string, given: string) {
  const a = compact(given);
  const b = compact(expected);
  if (!a || !b) return false;
  if (a === b) return true;
  const givenFactors = factorParts(given);
  const expectedFactors = factorParts(expected);
  if (!givenFactors || !expectedFactors || givenFactors.length !== expectedFactors.length) return false;
  return givenFactors.every((part, index) => part === expectedFactors[index]);
}

/** Accept the step answer, or the worked solution, including swapped factors. */
export function gradeScaffoldAnswer(expected: string, given: string, solution?: string) {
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

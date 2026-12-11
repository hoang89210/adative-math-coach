export const DEMO_GRADES = ["4", "7", "10"] as const;
export type DemoGrade = (typeof DEMO_GRADES)[number];

export const DEMO_BANNER =
  "Demo Mode — saved sample, nothing is saved. This is not a live model result.";

export function nearestDemoGrade(grade: string): DemoGrade {
  const g = grade.trim().toUpperCase();
  if (g === "K" || g === "1" || g === "2" || g === "3" || g === "4" || g === "5") {
    return "4";
  }
  if (g === "6" || g === "7" || g === "8") return "7";
  return "10";
}

export function demoPackUrl(grade: string) {
  return `/demo/demo-grade-${nearestDemoGrade(grade)}.json`;
}

export type DemoSampleQuestion = {
  question: string;
  correct_answer: string;
  explanation?: string;
};

/**
 * N11: the demo study sheet is built ONLY from the saved sample practice question of that
 * skill (a real math problem with its saved answer and explanation). The roadmap study moves
 * are instructions, not a math problem, so they are no longer shown as the worked example.
 * A skill with no saved sample question gets a sheet that says so (no steps, nothing invented).
 */
export function demoStudySheet(
  priority: {
    skill: string;
    whyNow?: string;
    masteryLooksLike?: string;
    studyMoves?: string[];
  },
  sample?: DemoSampleQuestion,
) {
  const moves = priority.studyMoves?.filter(Boolean) ?? [];
  const answer = sample?.correct_answer.replace(/^[A-D]\)\s*/, "") ?? "";
  return {
    title: priority.skill,
    skillSummary: priority.whyNow || "Saved sample for " + priority.skill + ".",
    keyIdea:
      priority.masteryLooksLike ||
      "This saved sample is about " + priority.skill + ". It is not a live model result.",
    workedExample: sample
      ? {
          problem: sample.question,
          solution: (sample.explanation ? sample.explanation + " " : "") + "Answer: " + answer + ".",
        }
      : {
          problem: "No saved worked example for this skill in the demo.",
          solution: "Demo Mode only shows saved samples. It does not create new problems.",
        },
    commonMistakes: ["Rushing past the first step", "Skipping the check"],
    tryOnYourOwnTips: moves.length ? moves.slice(0, 3) : ["Retry the example without looking."],
    encouragement: "This is a saved sample sheet. It opens on this page, not in a new screen.",
  };
}

export function answersMatch(correct: string, given: string) {
  const a = given.trim().toLowerCase().replace(/\s+/g, " ");
  const c = correct.trim().toLowerCase().replace(/\s+/g, " ");
  if (!a) return false;
  if (a === c) return true;
  return /^[a-d]$/.test(a) && c.toLowerCase().startsWith(`${a})`);
}

export function scoreDemoAnswers(
  questions: Array<{ id: string; correct_answer: string; target_component_id: string }>,
  answers: Array<{ questionId: string; answer: string }>,
  components: Array<{ id: string; description: string }>,
) {
  const byId = new Map(answers.map((a) => [a.questionId, a.answer]));
  const labels = new Map(components.map((c) => [c.id, c.description]));
  const tallies = new Map<string, { correct: number; total: number }>();
  let score = 0;
  for (const q of questions) {
    const ok = answersMatch(q.correct_answer, byId.get(q.id) ?? "");
    if (ok) score += 1;
    const row = tallies.get(q.target_component_id) ?? { correct: 0, total: 0 };
    row.total += 1;
    if (ok) row.correct += 1;
    tallies.set(q.target_component_id, row);
  }
  const byComponent = [...tallies.entries()].map(([componentId, t]) => ({
    componentId,
    description: labels.get(componentId) ?? componentId,
    correct: t.correct,
    total: t.total,
    mastered: t.total > 0 && t.correct === t.total,
  }));
  return {
    score,
    total: questions.length,
    percent: questions.length ? Math.round((score / questions.length) * 100) : 0,
    byComponent,
    weakComponents: byComponent.filter((c) => !c.mastered),
    strongComponents: byComponent.filter((c) => c.mastered),
  };
}

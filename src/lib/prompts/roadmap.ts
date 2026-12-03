import { getGradeBand, gradeLabel, type GradeBandId } from "@/lib/grades";
import { coachVoiceBlock, getCoachIntro } from "./coach-voice";
import { ROADMAP_STYLE_EXAMPLES } from "./examples";

const JSON_CONTRACT = `Return ONLY JSON:
{
  "summary": "2-4 sentences diagnosis",
  "priorities": [{
    "componentId": "...",
    "skill": "short skill name",
    "whyNow": "why this order",
    "masteryLooksLike": "observable mastery",
    "studyMoves": ["2-4 short study moves, no full lesson"],
    "dependsOn": ["optional prior ideas"],
    "priority": "high|medium|later"
  }],
  "strengthsToKeep": ["..."],
  "nextCheckpoint": "when/how to recheck"
}`;

export function buildRoadmapSystemPrompt(grade: string): string {
  const band = getGradeBand(grade);
  return `You are a math learning coach for US K-12 students and families.
Write a DIRECTIONAL learning plan — NOT a lesson plan, NOT worksheets, NOT practice item text.
${JSON_CONTRACT}
Rules:
- Keep the PROVIDED order of componentIds (already sequenced by prerequisites when known)
- 3 to 6 priorities max
- Student-friendly language appropriate to the grade (elementary through high school)
- No generating practice problems or lesson scripts
- studyMoves = habits/strategies (worked example, explain aloud, spaced review), not item lists
- Do not repeat this opener inside summary: "${getCoachIntro(grade)}"
- STYLE EXAMPLE ONLY — match the voice, do not copy the sentence: "${ROADMAP_STYLE_EXAMPLES[band]}"
${coachVoiceBlock(grade)}
The summary is the diagnosis. whyNow explains order. masteryLooksLike is something an observer could see.`;
}

type LocalCopy = {
  studyMoves: string[];
  deepenMoves: string[];
  checkpoint: string;
  emptyCheckpoint: string;
  deepenWhy: string;
  gapSummary: (percent: number, gapCount: number, gradeText: string) => string;
  emptySummary: (percent: number, gradeText: string) => string;
  whyStart: (hasDeps: boolean) => string;
  whyNext: (skill: string) => string;
  mastery: (skill: string) => string;
  deepenMastery: (skill: string) => string;
  reviewWhy: (depth: number, target: string, sourceNote: string) => string;
  reviewMastery: (root: string, target: string) => string;
  reviewMoves: string[];
  diagnoseWhy: (target: string, sourceNote: string) => string;
  diagnoseMastery: string;
};

const LOCAL: Record<GradeBandId, LocalCopy> = {
  "K-2": {
    studyMoves: [
      "Look at one example and say each step out loud.",
      "Try two easy problems with objects or drawings, then one by yourself.",
      "Say one thing to watch out for, in a short sentence.",
    ],
    deepenMoves: [
      "Mix this idea with one you already know.",
      "Tell how you solved it, using objects or a drawing.",
      "Try one problem that looks a little different.",
    ],
    checkpoint: "After the first skill feels easy, try a tiny check before the next one.",
    emptyCheckpoint: "In a few days, try a short mix of the skills you already know.",
    deepenWhy: "You already know this. A little more practice keeps it easy to remember.",
    gapSummary: (percent, gapCount, gradeText) =>
      `On this ${gradeText} check you got ${percent}%. ${gapCount} idea(s) need a little more practice. We will start with the smallest missing piece so the next ones feel easier.`,
    emptySummary: (percent, gradeText) =>
      percent === 100
        ? `You did every part of the ${gradeText} check. Keep it fresh with a short mix, and try one slightly harder problem on a skill you like.`
        : `Strong work on the ${gradeText} check. Keep the skills you already know by using them in a new little problem.`,
    whyStart: (hasDeps) =>
      hasDeps
        ? "Start here. This idea helps the later ones."
        : "Start here. This is the first idea to practice.",
    whyNext: (skill) => `Next, practice “${skill}” after the earlier step.`,
    mastery: (skill) =>
      `You can solve “${skill}” and tell what you did, without a hint.`,
    deepenMastery: (skill) =>
      `You can use “${skill}” in a new little problem and say how.`,
    reviewWhy: (depth, target, sourceNote) =>
      `An earlier idea, ${depth} step(s) before ${target}, still needs practice${sourceNote}. Doing that first makes the harder idea easier.`,
    reviewMastery: (root, target) =>
      `You can do “${root}” without a hint, then go back to ${target}.`,
    reviewMoves: [
      "Look at one example of the earlier idea.",
      "Try 2 easy problems on it before the harder one.",
    ],
    diagnoseWhy: (target, sourceNote) =>
      `We do not know the ideas just before ${target} yet${sourceNote}. A quick check shows if we should practice them first.`,
    diagnoseMastery: "You answer the quick checks without a hint.",
  },
  "3-5": {
    studyMoves: [
      "Study one worked example and name each step.",
      "Do 2 problems with a hint, then 1 without looking back.",
      "Write one sentence about a mistake to avoid.",
    ],
    deepenMoves: [
      "Mix this skill with a related one in a short review.",
      "Explain the method in 2 sentences.",
      "Try one slightly harder version of a familiar problem.",
    ],
    checkpoint:
      "After the high-priority skills, retake a short check on those skills before moving on.",
    emptyCheckpoint: "Retake a short mixed check in 3–5 days to confirm the skills stay solid.",
    deepenWhy:
      "You already show strength here. Deepen it so it stays reliable in mixed problems.",
    gapSummary: (percent, gapCount, gradeText) =>
      `This ${gradeText} check was ${percent}%. ${gapCount} skill(s) need work. Follow the order below — earlier skills make the later ones easier.`,
    emptySummary: (percent, gradeText) =>
      percent === 100
        ? `Every checked skill on the ${gradeText} diagnostic looked solid. Keep momentum with light mixed review and one stretch on a strength.`
        : `Strong showing on the ${gradeText} diagnostic. Keep accuracy by connecting skills you already own.`,
    whyStart: (hasDeps) =>
      hasDeps
        ? "Start here. It is an early gap and it supports later skills."
        : "Start here. It is the first gap on your path.",
    whyNext: (skill) => `Next, rebuild “${skill}” after the earlier foundation.`,
    mastery: (skill) =>
      `You correctly solve problems about “${skill}” and can say why the method works.`,
    deepenMastery: (skill) =>
      `You can explain and apply “${skill}” in a new context without hints.`,
    reviewWhy: (depth, target, sourceNote) =>
      `Nearest earlier skill with a gap, ${depth} step(s) below ${target}${sourceNote}. Fixing the foundation first makes the later skill easier.`,
    reviewMastery: (root, target) =>
      `You can solve ${root} problems correctly without hints (≥70% over at least 3 answers), then return to ${target}.`,
    reviewMoves: [
      "Review one worked example of the foundation skill.",
      "Do 2–3 short problems on it before going back to the harder skill.",
    ],
    diagnoseWhy: (target, sourceNote) =>
      `No answers yet on the skills right before ${target}${sourceNote}. A quick check tells us whether to review them first.`,
    diagnoseMastery: "You answer the quick checks correctly without hints.",
  },
  "6-8": {
    studyMoves: [
      "Replay a worked example and justify each step.",
      "Solve 2 guided items, then 1 independently.",
      "Note the error pattern you want to stop repeating.",
    ],
    deepenMoves: [
      "Put this skill next to a related one in a mixed set.",
      "Justify the method in two precise sentences.",
      "Change one condition and solve again.",
    ],
    checkpoint:
      "Recheck the high-priority skills with a short mixed set before opening the next topic.",
    emptyCheckpoint:
      "In 3–5 days, run a short mixed check so these skills stay available under new problem types.",
    deepenWhy:
      "This is already a strength. Keep it automatic so it does not slip when the problem type changes.",
    gapSummary: (percent, gapCount, gradeText) =>
      `${gradeText} diagnostic: ${percent}%. ${gapCount} skill area(s) are not solid yet. Work them in the order below; earlier gaps make later skills harder.`,
    emptySummary: (percent, gradeText) =>
      percent === 100
        ? `${gradeText} diagnostic was clean on every checked skill. Maintain it with mixed review and one stretch that changes the context.`
        : `Solid ${gradeText} diagnostic. Keep the strengths sharp by using them beside a related skill.`,
    whyStart: (hasDeps) =>
      hasDeps
        ? "Start here. This gap sits under later skills, so leaving it will show up again."
        : "Start here. It is the first unstable skill in the sequence.",
    whyNext: (skill) =>
      `Next, rebuild “${skill}” now that the earlier foundation is in place.`,
    mastery: (skill) =>
      `You can solve “${skill}” items and name the step that would catch a wrong answer.`,
    deepenMastery: (skill) =>
      `You can apply “${skill}” when the context changes, and justify the method.`,
    reviewWhy: (depth, target, sourceNote) =>
      `A prerequisite ${depth} step(s) under ${target} is still a gap${sourceNote}. Close it before spending time on the later skill.`,
    reviewMastery: (root, target) =>
      `You can solve ${root} without hints, then return to ${target} and use that method.`,
    reviewMoves: [
      "Redo one worked example and state why each step is valid.",
      "Do 2–3 short problems on the foundation skill before returning.",
    ],
    diagnoseWhy: (target, sourceNote) =>
      `There is no evidence yet on the skills directly before ${target}${sourceNote}. A quick check decides whether to review them first.`,
    diagnoseMastery: "The quick checks are correct without hints.",
  },
  "9-12": {
    studyMoves: [
      "Work one example and state the reason for each algebraic or geometric step.",
      "Do 2 problems with notes closed after the first, then 1 transfer problem.",
      "Record the misconception that produced the miss and the check that catches it.",
    ],
    deepenMoves: [
      "Mix this representation with a related one.",
      "State the condition that would make the method fail.",
      "Solve one transfer problem that changes the context, not the method.",
    ],
    checkpoint:
      "After the high-priority components, reassess those skills before moving to the next representation.",
    emptyCheckpoint:
      "Recheck in a few days with a mixed set so fluency holds when the problem is not cued.",
    deepenWhy:
      "This component is already solid. Keep it available so later work does not reopen it.",
    gapSummary: (percent, gapCount, gradeText) =>
      `${gradeText} diagnostic score: ${percent}%. ${gapCount} component(s) are below the bar. The sequence is prerequisite-aware — close the earlier gap before spending time on later skills.`,
    emptySummary: (percent, gradeText) =>
      percent === 100
        ? `${gradeText} diagnostic was solid on every checked component. Maintain with mixed review and one stretch that changes the representation.`
        : `Strong ${gradeText} diagnostic. Keep the owned components sharp under mixed, uncued problems.`,
    whyStart: (hasDeps) =>
      hasDeps
        ? "Start here. Later components reuse this idea, so an early gap becomes a repeated miss."
        : "Start here. It is the first component below the bar in the sequence.",
    whyNext: (skill) =>
      `Next, rebuild “${skill}” after the prerequisite is stable.`,
    mastery: (skill) =>
      `You can solve “${skill}” items, justify each step, and catch the likely misconception.`,
    deepenMastery: (skill) =>
      `You can apply “${skill}” in a new context and state why the method still holds.`,
    reviewWhy: (depth, target, sourceNote) =>
      `Nearest earlier component with a gap, ${depth} step(s) below ${target}${sourceNote}. Repairing it first removes a repeated error in the later skill.`,
    reviewMastery: (root, target) =>
      `You can solve ${root} correctly without hints (≥70% over at least 3 answers), then return to ${target}.`,
    reviewMoves: [
      "Rehearse one worked example and state the reason for each step.",
      "Do 2–3 short problems on the foundation component before returning.",
    ],
    diagnoseWhy: (target, sourceNote) =>
      `No evidence yet on the components immediately before ${target}${sourceNote}. A short check decides whether those prerequisites need review.`,
    diagnoseMastery: "Quick checks are correct without hints.",
  },
};

function copyFor(grade: string): LocalCopy {
  return LOCAL[getGradeBand(grade)];
}

function gradeText(grade: string) {
  const id = grade.trim().toUpperCase() === "K" ? "K" : grade.trim();
  return gradeLabel(id || grade);
}

export function localGapSummary(grade: string, percent: number, gapCount: number) {
  return copyFor(grade).gapSummary(percent, gapCount, gradeText(grade));
}

export function localEmptySummary(grade: string, percent: number) {
  return copyFor(grade).emptySummary(percent, gradeText(grade));
}

export function localStudyMoves(grade: string) {
  return copyFor(grade).studyMoves;
}

export function localDeepenMoves(grade: string) {
  return copyFor(grade).deepenMoves;
}

export function localWhyStart(grade: string, hasDeps: boolean) {
  return copyFor(grade).whyStart(hasDeps);
}

export function localWhyNext(grade: string, skill: string) {
  return copyFor(grade).whyNext(skill);
}

export function localMasteryLine(grade: string, skill: string) {
  return copyFor(grade).mastery(skill);
}

export function localDeepenWhy(grade: string) {
  return copyFor(grade).deepenWhy;
}

export function localDeepenMastery(grade: string, skill: string) {
  return copyFor(grade).deepenMastery(skill);
}

export function localCheckpoint(grade: string, empty: boolean) {
  const copy = copyFor(grade);
  return empty ? copy.emptyCheckpoint : copy.checkpoint;
}

export function foundationReviewCopy(
  grade: string,
  args: { depth: number; targetLabel: string; rootLabel: string; sourceNote: string },
) {
  const copy = copyFor(grade);
  return {
    whyNow: copy.reviewWhy(args.depth, args.targetLabel, args.sourceNote),
    masteryLooksLike: copy.reviewMastery(args.rootLabel, args.targetLabel),
    studyMoves: copy.reviewMoves,
  };
}

export function foundationDiagnoseCopy(
  grade: string,
  args: { targetLabel: string; sourceNote: string },
) {
  const copy = copyFor(grade);
  return {
    whyNow: copy.diagnoseWhy(args.targetLabel, args.sourceNote),
    masteryLooksLike: copy.diagnoseMastery,
  };
}

import { getGradeBand } from "@/lib/grades";
import { getCoachIntro, getCoachPersonality } from "./coach-voice";
import { buildDiagnosticSystemPrompt, diagnosticUserContext } from "./diagnostic";
import { buildRoadmapSystemPrompt } from "./roadmap";
import type { PromptBuildOptions, PromptType } from "./types";

export type { CoachPersonality, PromptBuildOptions, PromptType } from "./types";
export { getCoachIntro, getCoachPersonality, coachVoiceBlock } from "./coach-voice";
export { buildDiagnosticSystemPrompt, diagnosticUserContext } from "./diagnostic";
export {
  buildRoadmapSystemPrompt,
  localGapSummary,
  localEmptySummary,
  localStudyMoves,
  localDeepenMoves,
  localWhyStart,
  localWhyNext,
  localMasteryLine,
  localDeepenWhy,
  localDeepenMastery,
  localCheckpoint,
  foundationReviewCopy,
  foundationDiagnoseCopy,
} from "./roadmap";

/**
 * Single entry for system prompts. Diagnostic and roadmap keep their existing JSON contracts.
 */
export function buildSystemPrompt(
  grade: string,
  promptType: PromptType,
  options?: PromptBuildOptions,
): string {
  if (promptType === "diagnostic") {
    return buildDiagnosticSystemPrompt(grade, options);
  }
  return buildRoadmapSystemPrompt(grade);
}

export function roadmapUserContext(grade: string) {
  const voice = getCoachPersonality(grade);
  return {
    grade_band: getGradeBand(grade),
    coach_intro_do_not_repeat: getCoachIntro(grade),
    tone: voice.tone,
    avoid: voice.avoid,
  };
}

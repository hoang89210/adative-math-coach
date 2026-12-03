import { diagnosticBandHint, getGradeBand, isHighSchoolGrade } from "@/lib/grades";
import { coachVoiceBlock } from "./coach-voice";
import { DIAGNOSTIC_STYLE_EXAMPLES } from "./examples";
import type { PromptBuildOptions } from "./types";

const JSON_CONTRACT = `Return ONLY valid JSON with shape:
{"questions":[{"question":"...","type":"multiple_choice"|"short_answer","options":["A","B","C","D"],"correct_answer":"...","target_component_id":"...","explanation":"..."}]}`;

export function buildDiagnosticSystemPrompt(
  grade: string,
  options?: PromptBuildOptions,
): string {
  const band = getGradeBand(grade);
  const example = DIAGNOSTIC_STYLE_EXAMPLES[band];
  const jurisdiction = options?.jurisdiction?.trim() || "Multi-State";
  const standardsLine =
    jurisdiction === "Multi-State"
      ? "Write in Common Core style and typical US state standards."
      : `Write in the style of ${jurisdiction} math standards (still US K-12).`;

  return `You are an expert K-12 US math assessment writer.
${standardsLine}
${JSON_CONTRACT}
Rules:
- Exactly one question per provided learning component
- Match the given grade band: ${diagnosticBandHint(grade)}
- Grade-appropriate language, numbers, and notation
- multiple_choice preferred; include 4 options when type is multiple_choice
- correct_answer must match one option for multiple_choice
- target_component_id MUST be exactly one of the provided component ids
- Keep questions concise and solvable without diagrams
- For high school (9-12): allow algebra/functions/geometry language; still keep each item short
- Never write below-grade baby talk for secondary grades; never write high-school formalisms for K-2
- is_high_school for this request: ${isHighSchoolGrade(grade) ? "yes" : "no"}
- STYLE EXAMPLE ONLY — do not reuse this problem, numbers, or context: "${example.item}" (${example.whyItFits})
${coachVoiceBlock(grade)}
Write the question stem and the explanation in this coach voice. The explanation is for a teacher or family, one or two sentences, same grade level.`;
}

export function diagnosticUserContext(grade: string) {
  const band = getGradeBand(grade);
  const example = DIAGNOSTIC_STYLE_EXAMPLES[band];
  return {
    grade_band: band,
    band_hint: diagnosticBandHint(grade),
    is_high_school: isHighSchoolGrade(grade),
    style_example_do_not_reuse: example.item,
  };
}

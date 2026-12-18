import { diagnosticBandHint, getGradeBand, isHighSchoolGrade } from "@/lib/grades";
import { coachVoiceBlock } from "./coach-voice";
import { DIAGNOSTIC_STYLE_EXAMPLES } from "./examples";
import type { PromptBuildOptions } from "./types";

const JSON_CONTRACT = `Return ONLY valid JSON with shape:
{"questions":[{"question":"...","type":"multiple_choice"|"short_answer","options":["A","B","C","D"],"check":"1-2 short solving steps","correct_answer":"...","target_component_id":"...","explanation":"..."}]}`;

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

  // Grade 8 fix: the count is stated explicitly; without it the model often
  // returned only 1 question for Grade 7/8 component sets.
  const countLine =
    options?.componentCount && options.componentCount > 0
      ? `- Write exactly ${options.componentCount} questions: exactly one question per provided learning component (the "questions" array MUST contain ${options.componentCount} items, one for each component id)`
      : "- Exactly one question per provided learning component";
  return `You are an expert K-12 US math assessment writer.
${standardsLine}
${JSON_CONTRACT}
Rules:
${countLine}
- Match the given grade band: ${diagnosticBandHint(grade)}
- Grade-appropriate language, numbers, and notation
- multiple_choice preferred; include 4 options when type is multiple_choice
- correct_answer must match one option for multiple_choice
- Before choosing "correct_answer", solve the problem in a short "check" field (1-2 brief steps, e.g. "check": "1/10 = 10/100; 10/100 + 3/100 = 13/100") placed BEFORE "correct_answer" in each question object; "correct_answer" must equal the result of "check"
- Multiple-choice options must all be different: never repeat a choice, and never include two choices that are mathematically equivalent (for example "1/2" and "5/10", or "0.5" and "1/2"). Exactly ONE option may be correct
- Never refer to a diagram, figure, graph, plot, chart, table, picture, or image that is not written out in the question text (never write "the box plot below", "the graph above", or "as shown"); describe any data in words or inline numbers instead
- Before writing correct_answer, solve the problem yourself step by step and check the arithmetic (for example 3/10 + 4/100 = 30/100 + 4/100 = 34/100); the explanation must show the same result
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

import type { StudySheet } from "@/lib/types/quiz";

export type TutorSheet = {
  title: string;
  skillSummary?: string;
  keyIdea?: string;
  problem?: string;
  solution?: string;
  mistakes?: string[];
  tips?: string[];
};

export function sheetForTutor(sheet: StudySheet): TutorSheet {
  return {
    title: sheet.title,
    skillSummary: sheet.skillSummary,
    keyIdea: sheet.keyIdea,
    problem: sheet.workedExample.problem,
    solution: sheet.workedExample.solution,
    mistakes: sheet.commonMistakes,
    tips: sheet.tryOnYourOwnTips,
  };
}

export function tutorDocument(sheet: TutorSheet) {
  return [
    `Title: ${sheet.title}`,
    sheet.skillSummary ? `Summary: ${sheet.skillSummary}` : "",
    sheet.keyIdea ? `Key idea: ${sheet.keyIdea}` : "",
    sheet.problem ? `Problem: ${sheet.problem}` : "",
    sheet.solution ? `Solution: ${sheet.solution}` : "",
    sheet.mistakes?.length ? `Mistakes: ${sheet.mistakes.join("; ")}` : "",
    sheet.tips?.length ? `Tips: ${sheet.tips.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function compact(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Citation must be a real span of the sheet, not a paraphrase. */
export function citationIsInSheet(document: string, citation: string) {
  const quote = compact(citation);
  if (quote.length < 12) return false;
  return compact(document).includes(quote);
}

import { answersEquivalent, normalizeText } from "@/lib/answer-match";

/**
 * P13-B3 deterministic question-quality checks, shared by diagnostic parsing,
 * practice parsing, and the question-bank validate/serve gates.
 * Pure functions; never invent or repair content — they only drop bad items.
 */

const OPTION_PREFIX = /^\s*[a-h]\s*[).:]\s+/i;

export function stripChoicePrefix(option: string): string {
  return String(option ?? "").replace(OPTION_PREFIX, "").trim();
}

/**
 * True when two MCQ choices are the same answer: identical after prefix/space/
 * case normalization, or mathematically equivalent (1/2 vs 5/10, 0.5 vs 1/2).
 */
export function choicesEquivalent(a: string, b: string): boolean {
  const x = stripChoicePrefix(a);
  const y = stripChoicePrefix(b);
  if (!x || !y) return false;
  if (normalizeText(x) === normalizeText(y)) return true;
  return answersEquivalent(x, y);
}

/** True when any pair of MCQ choices is duplicated or mathematically equivalent. */
export function hasDuplicateOrEquivalentChoices(options: readonly string[] | undefined): boolean {
  if (!options || options.length < 2) return false;
  for (let i = 0; i < options.length; i++) {
    for (let j = i + 1; j < options.length; j++) {
      if (choicesEquivalent(options[i], options[j])) return true;
    }
  }
  return false;
}

const VISUAL_NOUN =
  "(?:box[- ]?plots?|dot[- ]?plots?|line[- ]?plots?|stem[- ]and[- ]leaf(?:\\s+plots?)?|histograms?|bar\\s+(?:graphs?|charts?)|pie\\s+(?:charts?|graphs?)|scatter\\s*plots?|coordinate\\s+(?:planes?|grids?)|number\\s+lines?|diagrams?|figures?|pictures?|images?|illustrations?|drawings?|graphs?|tables?|charts?|plots?)";

const VISUAL_PATTERNS: RegExp[] = [
  // "the box plot below", "diagram above", "graph shown", "table given below"
  new RegExp(
    "\\b" + VISUAL_NOUN + "\\b(?:\\s+(?:shown|given|pictured|displayed|provided))?(?:\\s+(?:here|below|above))?\\s*(?:is\\s+)?\\b(?:below|above|shown|pictured)\\b",
    "i",
  ),
  // "below is a histogram", "above are the diagrams"
  new RegExp(
    "\\b(?:below|above)\\s*[,:]?\\s+(?:is|are)\\s+(?:the\\s+|a\\s+|an\\s+)?" + VISUAL_NOUN + "\\b",
    "i",
  ),
  // "shown below", "as shown", "pictured above", "see the figure"
  /\b(?:as\s+shown|shown\s+(?:below|above|here)|pictured\s+(?:below|above|here)|see\s+(?:the\s+)?(?:figure|diagram|image|picture|graph|table|chart))\b/i,
  // "according to the graph", "based on the table below", "use the diagram"
  new RegExp(
    "\\b(?:according\\s+to|based\\s+on|refer(?:ring)?\\s+to|use|using|look\\s+at|from)\\s+(?:the\\s+)?" + VISUAL_NOUN + "\\b",
    "i",
  ),
];

const EMBEDDED_VISUAL = /<svg\b|<img\b|<table\b|!\[[^\]]*\]\(|data:image\//i;

/** True when the text points at a visual that is not actually included. */
export function referencesMissingVisual(text: string): boolean {
  const t = String(text ?? "");
  if (!t || EMBEDDED_VISUAL.test(t)) return false;
  return VISUAL_PATTERNS.some((re) => re.test(t));
}

export type QualityIssue = "duplicate_or_equivalent_choices" | "missing_visual";

/** Returns the first quality issue for an item, or null when it is acceptable. */
export function questionQualityIssue(item: {
  question: string;
  options?: readonly string[];
}): QualityIssue | null {
  if (referencesMissingVisual(item.question)) return "missing_visual";
  if (item.options?.some((o) => referencesMissingVisual(o))) return "missing_visual";
  if (hasDuplicateOrEquivalentChoices(item.options)) return "duplicate_or_equivalent_choices";
  return null;
}

/**
 * One answer comparison for every grader: diagnostic (/api/diagnostic/grade),
 * practice (/api/practice/record), scaffold steps and Demo Mode.
 *
 * Number format is Western (US Common Core): "." is the decimal point and ","
 * only groups thousands ("1,200" = 1200). A comma that is not a valid
 * thousands group ("1,5", "1,20") is not a number, so it is never read as
 * 15 or 1.5.
 *
 * Pure functions, safe in the browser and on the server.
 */

/** Trim, lowercase, collapse inner whitespace. */
export function normalizeText(value: string): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function compact(text: string): string {
  return String(text ?? "").toLowerCase().replace(/\s+/g, "");
}

/** "x = 6" -> "6"; "$12" -> "12"; drops one trailing period. Commas are kept. */
function stripDecor(text: string): string {
  return String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]\s*=\s*/, "")
    .replace(/\$/g, "")
    .replace(/\.$/, "")
    .trim();
}

const GROUPED_THOUSANDS = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * Numeric value of "6", "6.0", ".5", "1/2", "-3/4", "1 1/2", "1,200",
 * "1,200.5", "$1,200", "x = 6". Anything else (including "1,5") -> null.
 */
export function parseNumber(text: string): number | null {
  let t = stripDecor(text);
  if (!t) return null;
  if (t.includes(",")) {
    if (!GROUPED_THOUSANDS.test(t)) return null;
    t = t.replace(/,/g, "");
  }
  const mixed = /^(-?)(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (mixed) {
    const d = Number(mixed[4]);
    if (d === 0) return null;
    const v = Number(mixed[2]) + Number(mixed[3]) / d;
    return mixed[1] ? -v : v;
  }
  const frac = /^(-?\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) {
    const d = Number(frac[2]);
    return d === 0 ? null : Number(frac[1]) / d;
  }
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return Number(t);
  return null;
}

function factorParts(text: string): string[] | null {
  const parts = [...text.matchAll(/\(([^()]+)\)/g)].map((m) => compact(m[1]));
  return parts.length >= 2 ? parts.sort() : null;
}

/**
 * Free-response equivalence: same text, same text without "x =" / "$",
 * same numeric value, or the same factors in any order.
 */
export function answersEquivalent(expected: string, given: string): boolean {
  const a = compact(given);
  const b = compact(expected);
  if (!a || !b) return false;
  if (a === b) return true;
  if (compact(stripDecor(given)) === compact(stripDecor(expected))) return true;
  const nv = parseNumber(given);
  const ne = parseNumber(expected);
  if (nv !== null && ne !== null) return Math.abs(nv - ne) < 1e-9;
  if (nv !== null || ne !== null) return false;
  const gf = factorParts(given);
  const ef = factorParts(expected);
  if (!gf || !ef || gf.length !== ef.length) return false;
  return gf.every((part, i) => part === ef[i]);
}

export type GradableQuestion = { correct_answer: string; options?: string[] };

const LETTER_PREFIX = /^([a-h])\)\s*/;

/**
 * Grade one answer.
 * - Multiple choice (options present): the learner must pick the keyed
 *   option, by its text or its letter (b, b., b)). A different option that
 *   happens to be numerically equal is still wrong.
 * - A key written as "B) 5/8" also accepts "b" and "5/8".
 * - Otherwise free response: answersEquivalent.
 */
export function gradeAnswer(question: GradableQuestion, given: string): boolean {
  const a = normalizeText(given);
  const c = normalizeText(question.correct_answer);
  if (!a || !c) return false;
  if (a === c) return true;

  const letter = /^([a-h])[.)]?$/.exec(a)?.[1];
  const keyPrefix = LETTER_PREFIX.exec(c);
  if (letter && keyPrefix && keyPrefix[1] === letter) return true;
  const keyBody = keyPrefix ? c.slice(keyPrefix[0].length) : null;

  const options = question.options?.length ? question.options.map(normalizeText) : null;
  if (options) {
    const keyIndex = options.findIndex((o) => o === c || (keyBody !== null && o === keyBody));
    if (letter) {
      return keyIndex >= 0 && keyIndex === letter.charCodeAt(0) - 97;
    }
    // learner typed/picked option text: it must be the keyed option itself
    if (keyBody !== null && a === keyBody) return true;
    return false;
  }

  if (letter) return false;
  if (keyBody !== null && answersEquivalent(keyBody, given)) return true;
  return answersEquivalent(question.correct_answer, given);
}

import { answersEquivalent } from "./answer-match";
import type { VerifiedBankRow } from "./qbank-store";

/** Pure bank selection. The browser never sees the bank id. */

export type SelectedBankItem = VerifiedBankRow & { publicId: string; options: string[] };

const LETTER_PREFIX_RE = /^\s*[a-d]\s*[).:]\s*/i;
const LETTER_ONLY_RE = /^\s*([a-d])\s*[).:]?\s*$/i;

export function stripOptionPrefix(option: string): string {
  return option.replace(LETTER_PREFIX_RE, "").trim();
}

/**
 * Normalize letter-format MCQ answers ("A"–"D", case-insensitive) to the
 * corresponding option text BEFORE shuffling options so shuffling never
 * misaligns the keyed answer.
 */
export function normalizeMcqAnswer(answer: string, options: string[]): string {
  const trimmed = answer.trim();
  const letterMatch = LETTER_ONLY_RE.exec(trimmed);
  if (letterMatch) {
    const idx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) {
      return stripOptionPrefix(options[idx]);
    }
  }
  const stripped = stripOptionPrefix(trimmed);
  if (stripped !== trimmed) {
    const matched = options.find((opt) => stripOptionPrefix(opt).toLowerCase() === stripped.toLowerCase());
    if (matched) return stripOptionPrefix(matched);
  }
  return trimmed;
}

export function mcqAnswerIndex(answer: string, options: string[]): number {
  const normalized = normalizeMcqAnswer(answer, options).toLowerCase();
  return options.findIndex((opt) => stripOptionPrefix(opt).toLowerCase() === normalized);
}

function hash(seed: string): number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function seededShuffle<T>(items: T[], seed: string): T[] {
  const out = [...items];
  let h = hash(seed);
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function prefixOptions(options: string[]): string[] {
  return options.map((text, i) => `${String.fromCharCode(65 + i)}) ${stripOptionPrefix(text)}`);
}

/**
 * Pick up to `count` verified MCQ/short items, preferring the requested LCs
 * in order. Options are shuffled per seed so the letter key stays in the
 * server token, not in a stable position.
 */
export function selectBankItems(input: {
  pool: VerifiedBankRow[];
  lcIds: string[];
  count: number;
  seed: string;
  seen?: string[];
}): SelectedBankItem[] {
  const seen = new Set(input.seen ?? []);
  const out: SelectedBankItem[] = [];
  const used = new Set<string>();
  for (const lcId of input.lcIds) {
    if (out.length >= input.count) break;
    const row = input.pool.find(
      (item) =>
        item.lcId === lcId &&
        !used.has(item.id) &&
        !seen.has(item.id) &&
        (item.kind === "mcq" || item.kind === "short"),
    );
    if (!row) continue;
    used.add(row.id);
    const rawOptions = row.options ?? [];
    const normalizedAnswer = row.kind === "mcq" ? normalizeMcqAnswer(row.answer, rawOptions) : row.answer;
    const cleanOptions = rawOptions.map(stripOptionPrefix);
    const shuffled = row.kind === "mcq" ? seededShuffle(cleanOptions, `${input.seed}:${row.id}`) : [];
    const prefixed = prefixOptions(shuffled);
    const matchedIdx =
      row.kind === "mcq"
        ? shuffled.findIndex((opt) => opt.toLowerCase() === normalizedAnswer.toLowerCase())
        : -1;
    out.push({
      ...row,
      answer: matchedIdx >= 0 ? prefixed[matchedIdx] : normalizedAnswer,
      publicId: `q${out.length + 1}`,
      options: prefixed,
    });
  }
  return out;
}

export type SolverVerdict = {
  chosenIndex?: number;
  otherCorrect?: number[];
  answer?: string;
  confident: boolean;
};

/** Q2: the MCQ solver must pick the keyed option and no other option. */
export function reSolvePassed(expectedIndex: number, verdict: SolverVerdict): boolean {
  return (
    expectedIndex >= 0 &&
    verdict.confident &&
    verdict.chosenIndex === expectedIndex &&
    Array.isArray(verdict.otherCorrect) &&
    verdict.otherCorrect.length === 0
  );
}

/** Q2: the short-answer solver must be confident and match via equivalence. */
export function shortAnswerReSolvePassed(expectedAnswer: string, verdict: SolverVerdict): boolean {
  const solved = String(verdict.answer ?? "").trim();
  if (!verdict.confident || !solved) return false;
  return answersEquivalent(expectedAnswer, solved);
}

export type RetireInput = {
  answered: number;
  correct: number;
  strongAnswered: number;
  strongCorrect: number;
  reports: number;
  topWrongShare: number;
};

/** Q4 thresholds. Returns a retire reason or null. */
export function retireReason(stats: RetireInput): string | null {
  if (stats.answered >= 10 && stats.strongAnswered >= 8 && stats.strongCorrect / Math.max(1, stats.strongAnswered) < 0.25) {
    return "suspect_key";
  }
  if (stats.answered >= 15 && stats.topWrongShare > 0.6) return "suspect_key";
  if (stats.answered >= 30 && stats.correct / stats.answered < 0.1) return "too_hard_or_wrong";
  if (stats.answered >= 50 && stats.correct / stats.answered > 0.98) return "no_information";
  if (stats.reports >= 2) return "reported";
  return null;
}

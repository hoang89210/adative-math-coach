import type { VerifiedBankRow } from "./qbank-store";

/** Pure bank selection. The browser never sees the bank id. */

export type SelectedBankItem = VerifiedBankRow & { publicId: string; options: string[] };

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
  return options.map((text, i) => `${String.fromCharCode(65 + i)}) ${text}`);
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
    const shuffled = row.kind === "mcq" ? seededShuffle(rawOptions, `${input.seed}:${row.id}`) : [];
    out.push({
      ...row,
      publicId: `q${out.length + 1}`,
      options: prefixOptions(shuffled),
    });
  }
  return out;
}

export type SolverVerdict = {
  chosenIndex: number;
  otherCorrect: number[];
  confident: boolean;
};

/** Q2: the solver must pick the keyed option and no other option. */
export function reSolvePassed(expectedIndex: number, verdict: SolverVerdict): boolean {
  return (
    verdict.confident &&
    verdict.chosenIndex === expectedIndex &&
    verdict.otherCorrect.length === 0
  );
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

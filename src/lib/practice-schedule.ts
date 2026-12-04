/**
 * Practice scheduling driven by the LC mastery map — pure functions, no I/O.
 *
 * Inputs are the Beta posteriors (lc-mastery.ts) and the time each LC was
 * last practiced (`amc_lc_mastery.updated_at`, already stored — no new table).
 *
 * Spaced review interval (days) for one LC:
 *
 *   interval = BASE[state] * (1 + STRETCH * strength) * (1 - UNCERTAINTY_CUT * u)
 *
 *   strength  = clamp((mean - 0.5) / 0.5, 0, 1)      how far above a coin flip
 *   u         = sd(Beta) / sd(Beta(1,1)) in [0, 1]   posterior uncertainty
 *                (a skill we know little about comes back sooner)
 *
 * An LC is DUE when elapsed >= interval. Order among candidates:
 *
 *   score = STATE_WEIGHT[state] * (1.2 - mean)   weak skills first
 *         + 0.5 * u                              uncertain skills next
 *         + log2(1 + overdueRatio)               long-overdue skills bubble up
 *
 * Gap LCs come back after 12h, learning LCs after ~1-4 days, mastered LCs
 * only after a week or more (low weight, so they never crowd out gaps).
 */

import {
  type BetaParams,
  type MasteryState,
  classifyMastery,
  masteryMean,
} from "./lc-mastery";

export const DAY_MS = 86_400_000;

export const BASE_INTERVAL_DAYS: Readonly<Record<MasteryState, number>> = {
  gap: 0.5,
  insufficient: 1,
  learning: 1.5,
  mastered: 7,
};
export const STRETCH = 2;
export const UNCERTAINTY_CUT = 0.5;
export const STATE_WEIGHT: Readonly<Record<MasteryState, number>> = {
  gap: 3,
  learning: 2,
  insufficient: 1.5,
  mastered: 0.5,
};
const PRIOR_SD = Math.sqrt(1 / 12); // sd of Beta(1,1)
const MAX_OVERDUE_RATIO = 8;

export type ScheduleInput = {
  posterior: BetaParams;
  /** ISO time of last practice/evidence; null/undefined = never practiced */
  lastPracticedAt?: string | null;
  now: Date;
};

export type LcSchedule = {
  state: MasteryState;
  mean: number;
  /** posterior sd relative to the uniform prior, 0..1 */
  uncertainty: number;
  intervalDays: number;
  /** ISO time the LC becomes due; null when never practiced (due now) */
  dueAt: string | null;
  elapsedDays: number | null;
  due: boolean;
  /** elapsed / interval, capped; 0 when never practiced */
  overdueRatio: number;
  score: number;
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function posteriorUncertainty(p: BetaParams): number {
  const s = p.alpha + p.beta;
  if (!(s > 0)) return 1;
  const sd = Math.sqrt((p.alpha * p.beta) / (s * s * (s + 1)));
  return clamp(sd / PRIOR_SD, 0, 1);
}

export function reviewIntervalDays(p: BetaParams): number {
  const state = classifyMastery(p);
  const strength = clamp((masteryMean(p) - 0.5) / 0.5, 0, 1);
  const u = posteriorUncertainty(p);
  return BASE_INTERVAL_DAYS[state] * (1 + STRETCH * strength) * (1 - UNCERTAINTY_CUT * u);
}

function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

export function scheduleLc(input: ScheduleInput): LcSchedule {
  const { posterior, now } = input;
  const state = classifyMastery(posterior);
  const mean = masteryMean(posterior);
  const u = posteriorUncertainty(posterior);
  const intervalDays = reviewIntervalDays(posterior);
  const last = parseTime(input.lastPracticedAt);
  const elapsedDays = last === null ? null : Math.max(0, (now.getTime() - last) / DAY_MS);
  const dueAt = last === null ? null : new Date(last + intervalDays * DAY_MS).toISOString();
  const due = elapsedDays === null ? true : elapsedDays + 1e-9 >= intervalDays;
  const overdueRatio =
    elapsedDays === null ? 0 : clamp(elapsedDays / intervalDays, 0, MAX_OVERDUE_RATIO);
  const score =
    STATE_WEIGHT[state] * (1.2 - mean) + 0.5 * u + Math.log2(1 + overdueRatio);
  return { state, mean, uncertainty: u, intervalDays, dueAt, elapsedDays, due, overdueRatio, score };
}

export type PracticeCandidate = LcSchedule & {
  lcId: string;
  reason: PracticeReason;
};

export type PracticeReason =
  | "gap_due"
  | "learning_due"
  | "insufficient_due"
  | "mastered_review"
  | "upcoming";

function reasonOf(s: LcSchedule): PracticeReason {
  if (!s.due) return "upcoming";
  if (s.state === "gap") return "gap_due";
  if (s.state === "learning") return "learning_due";
  if (s.state === "mastered") return "mastered_review";
  return "insufficient_due";
}

export const DEFAULT_QUEUE_LIMIT = 5;

/**
 * Ordered practice queue. Due LCs come first (by score, ties by lcId for
 * determinism). When nothing is due, the soonest-due non-mastered LCs are
 * returned flagged `upcoming` so the learner still gets a suggestion.
 */
export function selectPracticeQueue(params: {
  posteriors: Map<string, BetaParams>;
  /** lcId -> ISO last-practiced time (missing = never) */
  lastPracticedAt?: Record<string, string>;
  now?: Date;
  limit?: number;
  exclude?: Iterable<string>;
}): PracticeCandidate[] {
  const now = params.now ?? new Date();
  const limit = Math.max(1, params.limit ?? DEFAULT_QUEUE_LIMIT);
  const skip = new Set(params.exclude ?? []);
  const all: PracticeCandidate[] = [];
  for (const [lcId, posterior] of params.posteriors) {
    if (skip.has(lcId)) continue;
    const s = scheduleLc({ posterior, lastPracticedAt: params.lastPracticedAt?.[lcId], now });
    all.push({ ...s, lcId, reason: reasonOf(s) });
  }
  const byScore = (a: PracticeCandidate, b: PracticeCandidate) =>
    b.score - a.score || a.lcId.localeCompare(b.lcId);
  const due = all.filter((c) => c.due).sort(byScore);
  if (due.length > 0) return due.slice(0, limit);
  return all
    .filter((c) => c.state !== "mastered")
    .sort(
      (a, b) =>
        (Date.parse(a.dueAt ?? "") || 0) - (Date.parse(b.dueAt ?? "") || 0) ||
        a.lcId.localeCompare(b.lcId),
    )
    .slice(0, limit);
}

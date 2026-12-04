import { getStandardIndex } from "@/lib/data/learning-components";
import type { BetaParams } from "@/lib/lc-mastery";
import { buildLcMasteryReport } from "@/lib/lc-mastery-report";
import {
  type MapUpdate,
  type NextSkill,
  applyPracticeResult,
  suggestNextSkill,
} from "@/lib/practice-loop";
import { type PracticeCandidate, selectPracticeQueue } from "@/lib/practice-schedule";

/** Server-side glue (reads data/): labels + root-gap lookup around the pure loop. */

export function lcDescription(lcId: string): string {
  return getStandardIndex().components.get(lcId)?.description ?? lcId;
}

export type LabeledCandidate = Pick<
  PracticeCandidate,
  "lcId" | "state" | "mean" | "uncertainty" | "due" | "dueAt" | "reason" | "intervalDays"
> & { description: string };

export function labeledPracticeQueue(params: {
  posteriors: Map<string, BetaParams>;
  lastPracticedAt?: Record<string, string>;
  now?: Date;
  limit?: number;
}): LabeledCandidate[] {
  return selectPracticeQueue(params).map((c) => ({
    lcId: c.lcId,
    description: lcDescription(c.lcId),
    state: c.state,
    mean: Math.round(c.mean * 1e4) / 1e4,
    uncertainty: Math.round(c.uncertainty * 1e4) / 1e4,
    due: c.due,
    dueAt: c.dueAt,
    reason: c.reason,
    intervalDays: Math.round(c.intervalDays * 100) / 100,
  }));
}

export type PracticeFollowUp = {
  update: Omit<MapUpdate, "deltas">;
  next: (NextSkill & { description: string }) | null;
};

/**
 * After a finished practice set: apply the result to the learner's
 * posteriors (as loaded BEFORE the write), report how the map moved, and
 * suggest the next skill (root-gap prerequisite first, else the due queue).
 */
export function buildPracticeFollowUp(params: {
  posteriorsBefore: Map<string, BetaParams>;
  lastPracticedAt?: Record<string, string>;
  lcId: string;
  items: Array<{ correct: boolean }>;
  jurisdiction?: string;
  grade?: string;
  now?: Date;
}): PracticeFollowUp {
  const now = params.now ?? new Date();
  const { posteriors, update } = applyPracticeResult({
    posteriors: params.posteriorsBefore,
    lcId: params.lcId,
    items: params.items,
  });
  let rootGapLcIds: string[] = [];
  try {
    rootGapLcIds = buildLcMasteryReport(posteriors, params.jurisdiction, params.grade)
      .rootGaps.filter((r) => r.kind === "review" && r.root?.lcId)
      .map((r) => r.root!.lcId as string);
  } catch {
    // root-gap data is best effort; the due queue still works
  }
  const next = suggestNextSkill({
    posteriors,
    justPracticed: params.lcId,
    // the skill just practiced is "now"; others keep their stored time
    lastPracticedAt: { ...params.lastPracticedAt, [params.lcId]: now.toISOString() },
    rootGapLcIds,
    now,
  });
  const rest = {
    lcId: update.lcId,
    before: update.before,
    after: update.after,
    transition: update.transition,
    stateChanged: update.stateChanged,
  };
  return { update: rest, next: next ? { ...next, description: lcDescription(next.lcId) } : null };
}

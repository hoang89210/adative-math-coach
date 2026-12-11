/**
 * "Finish practice -> map updates -> next skill" — pure functions, no I/O.
 */

import {
  type BetaDelta,
  type BetaParams,
  type MasteryState,
  applyDeltas,
  classifyMastery,
  deltasFromObservations,
  masteryMean,
  prior,
} from "./lc-mastery";
import { type PracticeCandidate, type PracticeReason, selectPracticeQueue } from "./practice-schedule";

export type Transition = "improved" | "declined" | "unchanged";

export type MapUpdate = {
  lcId: string;
  before: { mean: number; state: MasteryState };
  after: { mean: number; state: MasteryState };
  /** what the map shows: state change wins; else direction of the mean */
  transition: Transition;
  stateChanged: boolean;
  deltas: BetaDelta[];
};

const STATE_RANK: Record<MasteryState, number> = {
  insufficient: 0,
  gap: 1,
  learning: 2,
  mastered: 3,
};

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Apply one finished practice set to a posterior map (does not mutate input). */
export function applyPracticeResult(params: {
  posteriors: Map<string, BetaParams>;
  lcId: string;
  items: Array<{ correct: boolean }>;
}): { posteriors: Map<string, BetaParams>; update: MapUpdate } {
  const { posteriors, lcId } = params;
  const deltas = deltasFromObservations(
    params.items.map((i) => ({ lcIds: [lcId], correct: i.correct })),
  );
  const beforeP = posteriors.get(lcId) ?? prior();
  const next = applyDeltas(posteriors, deltas);
  const afterP = next.get(lcId) ?? beforeP;
  const before = { mean: r4(masteryMean(beforeP)), state: classifyMastery(beforeP) };
  const after = { mean: r4(masteryMean(afterP)), state: classifyMastery(afterP) };
  const stateChanged = before.state !== after.state;
  let transition: Transition = "unchanged";
  if (stateChanged && STATE_RANK[after.state] !== STATE_RANK[before.state]) {
    transition = STATE_RANK[after.state] > STATE_RANK[before.state] ? "improved" : "declined";
  } else if (after.mean > before.mean + 1e-6) transition = "improved";
  else if (after.mean < before.mean - 1e-6) transition = "declined";
  return { posteriors: next, update: { lcId, before, after, transition, stateChanged, deltas } };
}

export type NextSkill = {
  lcId: string;
  state: MasteryState;
  mean: number;
  reason: PracticeReason | "root_gap" | "keep_going";
  due: boolean;
};

/**
 * Suggest the next skill after `justPracticed` was updated in `posteriors`.
 *
 *  1. A root-gap prerequisite (when the caller supplies one that has an LC
 *     and is still a gap/learning) goes first: fix foundations before
 *     building on them.
 *  2. Otherwise the top of the due queue, excluding the skill just practiced.
 *  3. If the only thing left is the skill just practiced and it is still not
 *     mastered, suggest it again ("keep_going"); else null.
 */
export function suggestNextSkill(params: {
  posteriors: Map<string, BetaParams>;
  justPracticed: string;
  lastPracticedAt?: Record<string, string>;
  rootGapLcIds?: string[];
  now?: Date;
}): NextSkill | null {
  const { posteriors, justPracticed } = params;
  const toNext = (c: PracticeCandidate, reason: NextSkill["reason"]): NextSkill => ({
    lcId: c.lcId,
    state: c.state,
    mean: r4(c.mean),
    reason,
    due: c.due,
  });

  for (const id of params.rootGapLcIds ?? []) {
    const p = posteriors.get(id);
    if (!p || id === justPracticed) continue;
    const state = classifyMastery(p);
    if (state === "gap" || state === "learning") {
      return { lcId: id, state, mean: r4(masteryMean(p)), reason: "root_gap", due: true };
    }
  }

  const queue = selectPracticeQueue({
    posteriors,
    lastPracticedAt: params.lastPracticedAt,
    now: params.now,
    limit: 1,
    exclude: [justPracticed],
  });
  if (queue.length > 0) return toNext(queue[0], queue[0].reason);

  const own = posteriors.get(justPracticed);
  if (own && classifyMastery(own) !== "mastered") {
    const state = classifyMastery(own);
    return {
      lcId: justPracticed,
      state,
      mean: r4(masteryMean(own)),
      reason: "keep_going",
      due: true,
    };
  }
  return null;
}

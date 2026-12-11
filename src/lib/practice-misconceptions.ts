/**
 * Misconception-targeted practice items — pure functions.
 * Hints come from data/misconception-index.json via a `lookup` function so
 * tests need no files.
 */

export type MisconceptionHint = { id: string; description: string };
export type HintLookup = (componentId: string, limit: number) => MisconceptionHint[];

export const MAX_TARGETED_ITEMS = 2;

/** Hints to target for one skill (deduped, non-empty descriptions). */
export function pickPracticeMisconceptions(
  componentId: string,
  lookup: HintLookup,
  max = MAX_TARGETED_ITEMS,
): MisconceptionHint[] {
  const seen = new Set<string>();
  const out: MisconceptionHint[] = [];
  for (const h of lookup(componentId, max * 3)) {
    const description = String(h.description ?? "").trim().slice(0, 300);
    if (!h.id || !description || seen.has(h.id)) continue;
    seen.add(h.id);
    out.push({ id: h.id, description });
    if (out.length >= max) break;
  }
  return out;
}

type TaggableQuestion = {
  id: string;
  explanation: string;
  misconception_id?: string;
  misconception_hint?: string;
};

/**
 * Tag questions with misconceptions. `requested` holds the LLM's chosen
 * misconception ids per question index (may be missing/invalid); unknown ids
 * are ignored. Any hint not yet used is assigned to the LAST untagged
 * questions so the targeted items sit at the end of the quiz.
 */
export function tagMisconceptionItems<Q extends TaggableQuestion>(
  questions: Q[],
  hints: MisconceptionHint[],
  requested: Array<string | undefined> = [],
): Q[] {
  if (hints.length === 0) return questions;
  const byId = new Map(hints.map((h) => [h.id, h]));
  const used = new Set<string>();
  const tagged = questions.map((q, i) => {
    const h = byId.get(String(requested[i] ?? ""));
    if (!h || used.has(h.id)) return q;
    used.add(h.id);
    return withHint(q, h);
  });
  const remaining = hints.filter((h) => !used.has(h.id));
  for (let k = 0; k < remaining.length; k++) {
    for (let i = tagged.length - 1; i >= 0; i--) {
      if (!tagged[i].misconception_id) {
        tagged[i] = withHint(tagged[i], remaining[k]);
        break;
      }
    }
  }
  return tagged;
}

function withHint<Q extends TaggableQuestion>(q: Q, h: MisconceptionHint): Q {
  return {
    ...q,
    misconception_id: h.id,
    misconception_hint: h.description,
    explanation: q.explanation.includes(h.description)
      ? q.explanation
      : `${q.explanation} Common mistake: ${h.description}`.trim(),
  };
}

/** Hints to show after grading: the misconceptions of questions answered wrong. */
export function hintsForWrongAnswers(
  questions: Array<{ id: string; misconception_id?: string; misconception_hint?: string }>,
  wrongQuestionIds: string[],
): MisconceptionHint[] {
  const wrong = new Set(wrongQuestionIds);
  const seen = new Set<string>();
  const out: MisconceptionHint[] = [];
  for (const q of questions) {
    if (!wrong.has(q.id) || !q.misconception_id || !q.misconception_hint) continue;
    if (seen.has(q.misconception_id)) continue;
    seen.add(q.misconception_id);
    out.push({ id: q.misconception_id, description: q.misconception_hint });
  }
  return out;
}

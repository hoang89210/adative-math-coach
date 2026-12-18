import { dbEnabled, dbQuery, noteDbTimeout } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import { retireReason } from "./qbank-select";

/**
 * Q4: record served question attempts into amc_question_attempts, update
 * amc_question_bank_stats, refresh difficulty_p, and auto-retire items that
 * cross the documented retireReason thresholds. Always fail-open so stats
 * never break grading.
 */

export type BankAttemptRecord = {
  itemId: string;
  learnerId?: string | null;
  sessionId?: string | null;
  lcId: string;
  surface: "diagnostic" | "practice" | "scaffold";
  answered: boolean;
  correct: boolean | null;
  chosenIdx?: number | null;
  usedHint?: boolean;
  priorMean?: number | null;
  activeMs?: number | null;
};

const STRONG_PRIOR_THRESHOLD = 0.75;
const MIN_DIFFICULTY_SAMPLES = 10;

/** Empirical p-value (proportion correct) once enough answers exist. */
export function computeDifficultyP(answered: number, correct: number): number | null {
  if (!Number.isFinite(answered) || answered < MIN_DIFFICULTY_SAMPLES) return null;
  const p = Math.max(0, Math.min(1, correct / answered));
  return Number(p.toFixed(4));
}

/** Share of answers going to the most-chosen wrong option (when >0 wrong answers). */
export function computeTopWrongShare(
  optionCounts: Record<string, number> | null | undefined,
  answered: number,
  correct: number,
  correctOptionIdx?: number | null,
): number {
  if (!optionCounts || answered <= 0) return 0;
  let maxWrong = 0;
  for (const [k, raw] of Object.entries(optionCounts)) {
    const count = Number(raw);
    if (!Number.isFinite(count) || count <= 0) continue;
    if (correctOptionIdx !== null && correctOptionIdx !== undefined && Number(k) === correctOptionIdx) {
      continue;
    }
    if (count > maxWrong) maxWrong = count;
  }
  const wrongTotal = Math.max(0, answered - correct);
  if (wrongTotal <= 0) return 0;
  return Math.min(1, Math.min(maxWrong, wrongTotal) / answered);
}

/** Resolve 0-based chosen option index for an MCQ answer, or null. */
export function chosenOptionIndex(options: string[] | undefined, given: string): number | null {
  if (!options?.length || !given.trim()) return null;
  const norm = given.trim().toLowerCase();
  const idx = options.findIndex((opt) => opt.trim().toLowerCase() === norm);
  if (idx >= 0) return idx;
  const letter = /^([a-d])[.)]?$/.exec(norm)?.[1];
  if (letter) {
    const li = letter.charCodeAt(0) - 97;
    if (li >= 0 && li < options.length) return li;
  }
  return null;
}

export async function recordBankAttempts(attempts: BankAttemptRecord[]): Promise<void> {
  if (!attempts.length || !dbEnabled()) return;
  try {
    for (const a of attempts) {
      await dbQuery(
        `insert into amc_question_attempts (
           item_id, learner_id, session_id, lc_id, surface, served_at,
           answered, correct, chosen_idx, used_hint, prior_mean, active_ms
         ) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, now(), $6, $7, $8, $9, $10, $11)`,
        [
          a.itemId,
          a.learnerId ?? null,
          a.sessionId ?? null,
          a.lcId,
          a.surface,
          a.answered,
          a.correct,
          a.chosenIdx ?? null,
          Boolean(a.usedHint),
          a.priorMean ?? null,
          a.activeMs ?? null,
        ],
      );

      const isStrong =
        a.answered && typeof a.priorMean === "number" && a.priorMean >= STRONG_PRIOR_THRESHOLD;
      const ansInc = a.answered ? 1 : 0;
      const corInc = a.answered && a.correct === true ? 1 : 0;
      const strongAnsInc = isStrong ? 1 : 0;
      const strongCorInc = isStrong && a.correct === true ? 1 : 0;
      const hintInc = a.usedHint ? 1 : 0;
      const msInc = typeof a.activeMs === "number" && a.activeMs > 0 ? 1 : 0;
      const msSumInc = msInc ? Math.round(a.activeMs!) : 0;
      const optKey =
        a.answered && typeof a.chosenIdx === "number" && a.chosenIdx >= 0
          ? String(a.chosenIdx)
          : null;

      const statsRes = await dbQuery<{
        answered: number;
        correct: number;
        strong_answered: number;
        strong_correct: number;
        option_counts: Record<string, number> | null;
      }>(
        `insert into amc_question_bank_stats (
           item_id, shown, answered, correct, strong_answered, strong_correct,
           hint_used, ms_n, ms_sum, option_counts, updated_at
         ) values (
           $1::uuid, 1, $2, $3, $4, $5, $6, $7, $8,
           case when $9::text is not null then jsonb_build_object($9::text, 1) else '{}'::jsonb end,
           now()
         )
         on conflict (item_id) do update set
           shown = amc_question_bank_stats.shown + 1,
           answered = amc_question_bank_stats.answered + excluded.answered,
           correct = amc_question_bank_stats.correct + excluded.correct,
           strong_answered = amc_question_bank_stats.strong_answered + excluded.strong_answered,
           strong_correct = amc_question_bank_stats.strong_correct + excluded.strong_correct,
           hint_used = amc_question_bank_stats.hint_used + excluded.hint_used,
           ms_n = amc_question_bank_stats.ms_n + excluded.ms_n,
           ms_sum = amc_question_bank_stats.ms_sum + excluded.ms_sum,
           option_counts = case
             when $9::text is not null then
               jsonb_set(
                 amc_question_bank_stats.option_counts,
                 array[$9::text],
                 to_jsonb(coalesce((amc_question_bank_stats.option_counts ->> $9::text)::int, 0) + 1),
                 true
               )
             else amc_question_bank_stats.option_counts
           end,
           updated_at = now()
         returning answered, correct, strong_answered, strong_correct, option_counts`,
        [a.itemId, ansInc, corInc, strongAnsInc, strongCorInc, hintInc, msInc, msSumInc, optKey],
      );

      const st = statsRes.rows[0];
      if (!st) continue;
      const bankRow = await dbQuery<{ reports_count: number }>(
        `select reports_count from amc_question_bank where id = $1::uuid`,
        [a.itemId],
      );
      const reports = Number(bankRow.rows[0]?.reports_count ?? 0);
      const answered = Number(st.answered);
      const correct = Number(st.correct);
      const diffP = computeDifficultyP(answered, correct);
      const topWrongShare = computeTopWrongShare(st.option_counts, answered, correct);
      const reason = retireReason({
        answered,
        correct,
        strongAnswered: Number(st.strong_answered),
        strongCorrect: Number(st.strong_correct),
        reports,
        topWrongShare,
      });

      await dbQuery(
        `update amc_question_bank
            set difficulty_p = coalesce($2, difficulty_p),
                status = case when $3::text is not null and status = 'verified' then 'retired' else status end,
                retire_reason = case when $3::text is not null and retire_reason is null then $3::text else retire_reason end,
                retired_at = case when $3::text is not null and retired_at is null then now() else retired_at end,
                updated_at = now()
          where id = $1::uuid`,
        [a.itemId, diffP, reason],
      );
    }
  } catch (err) {
    noteDbTimeout(err);
    logError("qbank stats record failed", err);
  }
}

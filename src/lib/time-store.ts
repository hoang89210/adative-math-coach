import {
  dbEnabled,
  dbQuery,
  noteDbTimeout,
} from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import { isPaceSample, type TimeEvent } from "./time-events";

/**
 * T1 persistence. No runtime DDL: if migration 010 has not been applied we
 * simply skip writes (the app must keep working). Every statement touches
 * only amc_* tables and uses idempotent upserts, so a retried beacon cannot
 * create duplicate rows.
 */

let tableCheckAt = 0;
let tableReady = false;
const TABLE_CHECK_BACKOFF_MS = 60_000;

async function hasTimeTables(): Promise<boolean> {
  if (!dbEnabled()) return false;
  if (Date.now() < tableCheckAt) return tableReady;
  try {
    const { rows } = await dbQuery<{ t: string | null }>(
      `select to_regclass('amc_time_events')::text as t`,
    );
    tableReady = Boolean(rows[0]?.t);
  } catch (err) {
    noteDbTimeout(err);
    tableReady = false;
  }
  tableCheckAt = Date.now() + TABLE_CHECK_BACKOFF_MS;
  return tableReady;
}

const INSERT_EVENT_SQL = `
insert into amc_time_events (
  client_event_id, learner_id, session_id, surface, lc_id, item_ref, item_no,
  active_ms, wall_ms, idle_ms, hidden_ms, interactions, outcome, used_hint, answered_at
) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
on conflict (client_event_id) do nothing
`;

const UPSERT_PACE_SQL = `
insert into amc_learner_pace (learner_id, lc_id, kind, n, mean_ln, m2_ln, last_at)
values ($1, $2, 'item', 1, $3, 0, now())
on conflict (learner_id, lc_id, kind) do update set
  n = amc_learner_pace.n + 1,
  mean_ln = amc_learner_pace.mean_ln
    + ($3 - amc_learner_pace.mean_ln) / (amc_learner_pace.n + 1),
  m2_ln = amc_learner_pace.m2_ln
    + ($3 - amc_learner_pace.mean_ln)
      * ($3 - (amc_learner_pace.mean_ln
        + ($3 - amc_learner_pace.mean_ln) / (amc_learner_pace.n + 1))),
  last_at = now()
`;

export type TimeWriteContext = {
  learnerId: string | null;
  sessionId: string | null;
};

/**
 * Best-effort: returns true when all rows were written, false when the table
 * is absent or the DB is down. Never throws into the answering flow.
 */
export async function recordTimeEvents(
  events: TimeEvent[],
  ctx: TimeWriteContext,
): Promise<boolean> {
  if (!events.length || !(await hasTimeTables())) return false;
  try {
    for (const e of events) {
      await dbQuery(INSERT_EVENT_SQL, [
        e.clientEventId,
        ctx.learnerId,
        ctx.sessionId,
        e.surface,
        e.lcId,
        e.itemRef,
        e.itemNo,
        e.activeMs,
        e.wallMs,
        e.idleMs,
        e.hiddenMs,
        e.interactions,
        e.outcome,
        e.usedHint,
      ]);
    }
    if (ctx.learnerId) {
      const samples = new Map<string, number>();
      for (const e of events) {
        if (!isPaceSample(e) || !e.lcId) continue;
        const ln = Math.log(e.activeMs / 1000);
        if (Number.isFinite(ln)) samples.set(e.lcId, ln);
      }
      for (const [lcId, ln] of samples) {
        await dbQuery(UPSERT_PACE_SQL, [ctx.learnerId, lcId, ln]);
      }
    }
    return true;
  } catch (err) {
    noteDbTimeout(err);
    logError("time log write failed", err);
    return false;
  }
}

/** Test helper: forget the cached to_regclass result. */
export function resetTimeStoreForTests() {
  tableCheckAt = 0;
  tableReady = false;
}

import { dbEnabled, dbQuery } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import type { StepAttempt, StepResult } from "@/lib/scaffolding";

type Row = StepAttempt & { componentId: string; learnerId: string; at: string };

/** Fallback history when there is no DB (local dev). Bounded: oldest rows drop first. */
export const SCAFFOLD_MEMORY_MAX = 500;
const memory: Row[] = [];

export async function recordStepAttempt(input: {
  learnerId: string;
  componentId: string;
  stepId: number;
  result: StepResult;
  usedHint: boolean;
}) {
  const row: Row = {
    learnerId: input.learnerId,
    componentId: input.componentId,
    stepId: input.stepId,
    result: input.result,
    usedHint: input.usedHint,
    at: new Date().toISOString(),
  };
  memory.push(row);
  if (memory.length > SCAFFOLD_MEMORY_MAX) memory.splice(0, memory.length - SCAFFOLD_MEMORY_MAX);
  if (!dbEnabled()) return;
  try {
    await dbQuery(
      `insert into amc_scaffold_attempts (learner_id, component_id, step_id, result, used_hint)
       values ($1::uuid, $2, $3, $4, $5)`,
      [input.learnerId, input.componentId, input.stepId, input.result, input.usedHint],
    );
  } catch (err) {
    // The step still finishes if the log cannot be saved, but the failure is visible in logs.
    logError("scaffold: could not save step attempt", err);
  }
}

export async function loadStepAttempts(learnerId: string, componentId: string): Promise<StepAttempt[]> {
  if (dbEnabled()) {
    try {
      const { rows } = await dbQuery<{ step_id: number; result: StepResult; used_hint: boolean }>(
        `select step_id, result, used_hint
         from amc_scaffold_attempts
         where learner_id = $1::uuid and component_id = $2
         order by created_at asc`,
        [learnerId, componentId],
      );
      if (rows.length) {
        return rows.map((r) => ({
          stepId: r.step_id,
          result: r.result,
          usedHint: r.used_hint,
        }));
      }
    } catch (err) {
      logError("scaffold: could not load step history", err);
    }
  }
  return memory
    .filter((r) => r.learnerId === learnerId && r.componentId === componentId)
    .map(({ stepId, result, usedHint }) => ({ stepId, result, usedHint }));
}

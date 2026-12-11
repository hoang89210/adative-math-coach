import { dbEnabled, dbQuery } from "@/lib/db/client";
import type { StepAttempt, StepResult } from "@/lib/scaffolding";

type Row = StepAttempt & { componentId: string; learnerId: string; at: string };

const memory: Row[] = [];
let ensured = false;

async function ensureTable() {
  if (!dbEnabled() || ensured) return;
  await dbQuery(`create table if not exists amc_scaffold_attempts (
    id bigserial primary key,
    learner_id uuid not null,
    component_id text not null,
    step_id int not null,
    result text not null,
    used_hint boolean not null default false,
    created_at timestamptz not null default now()
  )`);
  ensured = true;
}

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
  if (!dbEnabled()) return;
  try {
    await ensureTable();
    await dbQuery(
      `insert into amc_scaffold_attempts (learner_id, component_id, step_id, result, used_hint)
       values ($1::uuid, $2, $3, $4, $5)`,
      [input.learnerId, input.componentId, input.stepId, input.result, input.usedHint],
    );
  } catch {
    // The step still finishes if the log cannot be saved.
  }
}

export async function loadStepAttempts(learnerId: string, componentId: string): Promise<StepAttempt[]> {
  if (dbEnabled()) {
    try {
      await ensureTable();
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
    } catch {
      // Fall through to memory.
    }
  }
  return memory
    .filter((r) => r.learnerId === learnerId && r.componentId === componentId)
    .map(({ stepId, result, usedHint }) => ({ stepId, result, usedHint }));
}

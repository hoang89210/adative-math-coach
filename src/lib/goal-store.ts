import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { dbEnabled, dbQuery, noteDbTimeout, sessionStoreKind } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";

export type StoredGoal = {
  learnerId: string;
  targetKind: "standard";
  targetId: string;
  targetCode: string;
  targetLabel: string;
  jurisdiction: string;
  deadline: string;
  createdBy: "student" | "parent" | "teacher";
  /** Never send this to the browser. */
  parentPinHash?: string | null;
};

const memory = new Map<string, StoredGoal>();
let tableMissingUntil = 0;

export function goalsEnabled(): boolean {
  return sessionStoreKind() !== "vercel-blob";
}

export function resetGoalStoreForTests() {
  memory.clear();
  tableMissingUntil = 0;
}

function fromRow(row: {
  learner_id: string;
  target_id: string;
  target_code: string;
  target_label: string;
  jurisdiction: string;
  deadline: string | Date;
  created_by: StoredGoal["createdBy"];
  parent_pin_hash?: string | null;
}): StoredGoal {
  const deadline = row.deadline instanceof Date
    ? row.deadline.toISOString().slice(0, 10)
    : String(row.deadline).slice(0, 10);
  return {
    learnerId: row.learner_id,
    targetKind: "standard",
    targetId: row.target_id,
    targetCode: row.target_code,
    targetLabel: row.target_label,
    jurisdiction: row.jurisdiction,
    deadline,
    createdBy: row.created_by,
    parentPinHash: row.parent_pin_hash ?? null,
  };
}

export function publicGoal(goal: StoredGoal | null) {
  if (!goal) return null;
  const { parentPinHash, ...rest } = goal;
  return { ...rest, lockedByParent: Boolean(parentPinHash) };
}

async function localPath(learnerId: string): Promise<string> {
  const dir = path.join(process.cwd(), "data", "learner-extras");
  await mkdir(dir, { recursive: true });
  return path.join(dir, `${learnerId.toLowerCase()}.json`);
}

export async function loadGoal(learnerId: string): Promise<StoredGoal | null> {
  if (!goalsEnabled()) return null;
  const key = learnerId.toLowerCase();
  if (!dbEnabled()) {
    if (memory.has(key)) return memory.get(key) ?? null;
    try {
      const raw = await readFile(await localPath(key), "utf8");
      const parsed = JSON.parse(raw) as StoredGoal;
      return parsed?.targetId ? parsed : null;
    } catch {
      return null;
    }
  }
  if (Date.now() < tableMissingUntil) return memory.get(key) ?? null;
  try {
    const res = await dbQuery<{
      learner_id: string;
      target_id: string;
      target_code: string;
      target_label: string;
      jurisdiction: string;
      deadline: string;
      created_by: StoredGoal["createdBy"];
    }>(
      `select learner_id, target_id, target_code, target_label, jurisdiction, deadline, created_by, parent_pin_hash
         from amc_learner_goals where learner_id = $1::uuid and status = 'active'`,
      [key],
    );
    return res.rows[0] ? fromRow(res.rows[0]) : null;
  } catch (err) {
    noteDbTimeout(err);
    tableMissingUntil = Date.now() + 60_000;
    logError("goal load failed", err);
    return memory.get(key) ?? null;
  }
}

export async function saveGoal(goal: StoredGoal): Promise<boolean> {
  if (!goalsEnabled()) return false;
  const key = goal.learnerId.toLowerCase();
  const stored = { ...goal, learnerId: key };
  memory.set(key, stored);
  if (!dbEnabled()) {
    await writeFile(await localPath(key), JSON.stringify(stored), "utf8");
    return true;
  }
  try {
    await dbQuery(
      `insert into amc_learner_goals (
         learner_id, target_kind, target_id, target_code, target_label, jurisdiction, deadline, created_by, parent_pin_hash, updated_at
       ) values ($1::uuid, 'standard', $2, $3, $4, $5, $6::date, $7, $8, now())
       on conflict (learner_id) do update set
         target_id = excluded.target_id,
         target_code = excluded.target_code,
         target_label = excluded.target_label,
         jurisdiction = excluded.jurisdiction,
         deadline = excluded.deadline,
         created_by = excluded.created_by,
         parent_pin_hash = excluded.parent_pin_hash,
         status = 'active',
         updated_at = now()`,
      [
        key,
        goal.targetId,
        goal.targetCode,
        goal.targetLabel,
        goal.jurisdiction,
        goal.deadline,
        goal.createdBy,
        goal.parentPinHash ?? null,
      ],
    );
    return true;
  } catch (err) {
    noteDbTimeout(err);
    tableMissingUntil = Date.now() + 60_000;
    logError("goal save failed", err);
    return false;
  }
}

export async function clearGoal(learnerId: string): Promise<void> {
  const key = learnerId.toLowerCase();
  memory.delete(key);
  if (!dbEnabled()) {
    try {
      await writeFile(await localPath(key), "{}", "utf8");
    } catch {
      // no file yet
    }
    return;
  }
  try {
    await dbQuery(
      `update amc_learner_goals set status = 'cancelled', updated_at = now() where learner_id = $1::uuid`,
      [key],
    );
  } catch (err) {
    noteDbTimeout(err);
    logError("goal clear failed", err);
  }
}

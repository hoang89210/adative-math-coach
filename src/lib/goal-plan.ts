/**
 * F3: one active goal (a standard code + a deadline). Pure planning on top of
 * the existing prerequisite graph. Parent PIN, daily minutes and cluster
 * targets stay for T4; the row shape can grow without a second goals table.
 */

import { getStandardIndex } from "@/lib/data/learning-components";
import { getPrereqEdges, standardStatus } from "@/lib/data/prereq-graph";
import { classifyMastery, type BetaParams } from "@/lib/lc-mastery";

export type GoalStatus = "done" | "on_track" | "behind";

export type ResolvedStandard = {
  id: string;
  code: string;
  label: string;
  jurisdiction: string;
};

export function resolveStandardCode(
  code: string,
  jurisdiction: string,
): { match: ResolvedStandard | null; suggestions: string[] } {
  const want = code.trim().toLowerCase();
  const idx = getStandardIndex();
  const hits: ResolvedStandard[] = [];
  for (const entry of idx.standards.values()) {
    if ((entry.code ?? "").trim().toLowerCase() !== want) continue;
    hits.push({
      id: entry.id,
      code: entry.code ?? code.trim(),
      label: entry.description.slice(0, 120),
      jurisdiction: entry.jurisdiction,
    });
  }
  const inState = hits.filter((h) => h.jurisdiction === jurisdiction);
  const pool = inState.length ? inState : hits.filter((h) => h.jurisdiction === "Multi-State");
  const suggestions = [...new Set(hits.map((h) => `${h.code} (${h.jurisdiction})`))].slice(0, 5);
  if (pool.length !== 1) return { match: null, suggestions };
  return { match: pool[0], suggestions };
}

export type GoalPathStep = {
  standardId: string;
  label: string;
  state: string;
  lcIds: string[];
  source: "real" | "heuristic";
};

export type GoalPlan = {
  status: GoalStatus;
  daysLeft: number;
  remainingLcIds: string[];
  path: GoalPathStep[];
  dataSource: "real" | "heuristic";
};

function daysUntil(deadline: string, now: Date): number {
  const end = Date.parse(`${deadline}T00:00:00Z`);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (!Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

/** Standards still short of mastered, prerequisites first, within root-gap limits. */
export function planTowardGoal(input: {
  standardId: string;
  deadline: string;
  posteriors: Map<string, BetaParams>;
  now?: Date;
}): GoalPlan {
  const now = input.now ?? new Date();
  const targetGrade = standardStatus(input.standardId, input.posteriors).grade;
  const seen = new Set<string>([input.standardId]);
  const queue: Array<{ id: string; depth: number; hops: number; heuristic: boolean }> = [
    { id: input.standardId, depth: 0, hops: 0, heuristic: false },
  ];
  const ordered: Array<{ id: string; heuristic: boolean }> = [];
  while (queue.length) {
    const node = queue.shift()!;
    ordered.push({ id: node.id, heuristic: node.heuristic });
    if (node.depth >= 3) continue;
    for (const edge of getPrereqEdges(node.id)) {
      if (seen.has(edge.id)) continue;
      const hops = node.hops + (edge.source === "heuristic" ? 1 : 0);
      if (hops > 1) continue;
      const grade = standardStatus(edge.id, input.posteriors).grade;
      if (
        targetGrade != null &&
        grade != null &&
        targetGrade - grade > 2
      ) {
        continue;
      }
      seen.add(edge.id);
      queue.push({
        id: edge.id,
        depth: node.depth + 1,
        hops,
        heuristic: node.heuristic || edge.source === "heuristic",
      });
    }
  }
  // Prerequisites before the target.
  ordered.sort((a, b) => Number(a.id === input.standardId) - Number(b.id === input.standardId));

  const path: GoalPathStep[] = [];
  const remaining = new Set<string>();
  let anyHeuristic = false;
  for (const step of ordered) {
    const entry = getStandardIndex().standards.get(step.id);
    const status = standardStatus(step.id, input.posteriors);
    if (step.heuristic) anyHeuristic = true;
    const openLcs = (entry?.lcIds ?? []).filter((lcId) => {
      const p = input.posteriors.get(lcId);
      if (!p) return true;
      return classifyMastery(p) !== "mastered";
    });
    if (status.state !== "mastered") {
      for (const lcId of openLcs) remaining.add(lcId);
    }
    path.push({
      standardId: step.id,
      label: entry?.code || entry?.description.slice(0, 80) || step.id,
      state: status.state,
      lcIds: openLcs,
      source: step.heuristic ? "heuristic" : "real",
    });
  }

  const daysLeft = daysUntil(input.deadline, now);
  const remainingLcIds = [...remaining];
  let status: GoalStatus = "on_track";
  if (remainingLcIds.length === 0 && standardStatus(input.standardId, input.posteriors).state === "mastered") {
    status = "done";
  } else if (daysLeft < 0 || remainingLcIds.length > daysLeft * 0.5) {
    status = "behind";
  }
  return {
    status,
    daysLeft,
    remainingLcIds,
    path,
    dataSource: anyHeuristic ? "heuristic" : "real",
  };
}

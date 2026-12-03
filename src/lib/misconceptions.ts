import fs from "fs";
import path from "path";

type MisconceptionHint = { id: string; description: string };

type MisconceptionIndex = {
  builtAt: string;
  byComponentId: Record<string, MisconceptionHint[]>;
};

let cached: MisconceptionIndex | null = null;

function loadIndex(): MisconceptionIndex | null {
  if (cached) return cached;
  const p = path.join(process.cwd(), "data", "misconception-index.json");
  if (!fs.existsSync(p)) return null;
  cached = JSON.parse(fs.readFileSync(p, "utf8")) as MisconceptionIndex;
  return cached;
}

export function getMisconceptionsForComponent(
  componentId: string,
  limit = 5,
): MisconceptionHint[] {
  const idx = loadIndex();
  if (!idx) return [];
  return (idx.byComponentId[componentId] ?? []).slice(0, limit);
}

export type WeakSkillMisconceptions = {
  componentId: string;
  skill: string;
  hints: MisconceptionHint[];
};

/** Attach known hints to weak skills. Skills with no index entry are omitted. */
export function selectMisconceptionsForWeak(
  weak: Array<{ componentId: string; description: string }>,
  lookup: (componentId: string, limit: number) => MisconceptionHint[],
  opts?: { perSkill?: number; maxSkills?: number },
): WeakSkillMisconceptions[] {
  const perSkill = opts?.perSkill ?? 2;
  const maxSkills = opts?.maxSkills ?? 6;
  const out: WeakSkillMisconceptions[] = [];
  for (const skill of weak) {
    if (out.length >= maxSkills) break;
    const hints = lookup(skill.componentId, perSkill).filter((h) => h.description);
    if (!hints.length) continue;
    out.push({
      componentId: skill.componentId,
      skill: skill.description,
      hints,
    });
  }
  return out;
}

import fs from "fs";
import path from "path";
import type { LearningComponent, RelatedStandard } from "./types";

type MathIndexFile = {
  builtAt: string;
  gradeSummary: Record<string, number>;
  byGrade: Record<string, LearningComponent[]>;
};

let cachedIndex: MathIndexFile | null = null;

function getIndexPath() {
  return path.join(process.cwd(), "data", "math-index.json");
}

function loadIndex(): MathIndexFile {
  if (cachedIndex) return cachedIndex;
  const indexPath = getIndexPath();
  if (!fs.existsSync(indexPath)) {
    throw new Error(
      `Missing math index at ${indexPath}. Run: node scripts/build-math-index.mjs`,
    );
  }
  const raw = fs.readFileSync(indexPath, "utf8");
  cachedIndex = JSON.parse(raw) as MathIndexFile;
  return cachedIndex;
}

function normalizeGrade(grade: string): string | null {
  const g = String(grade).trim();
  if (!g) return null;
  if (/^k$/i.test(g)) return "K";
  if (/^\d{1,2}$/.test(g)) return String(Number(g));
  return null;
}

function hasJurisdiction(c: LearningComponent, jurisdiction: string) {
  return c.relatedStandards.some((s) => s.jurisdiction === jurisdiction);
}

function matchesJurisdiction(
  c: LearningComponent,
  jurisdiction?: string,
): boolean {
  const jur = jurisdiction?.trim();
  if (!jur || jur === "All") return true;
  if (jur === "Multi-State") {
    return c.relatedStandards.some(
      (s) => !s.jurisdiction || s.jurisdiction === "Multi-State",
    );
  }
  return hasJurisdiction(c, jur) || hasJurisdiction(c, "Multi-State") ||
    c.relatedStandards.some((s) => !s.jurisdiction);
}

export type JurisdictionSelection = {
  components: LearningComponent[];
  /** Components that carry a standard from the requested jurisdiction. */
  matched: number;
  /** True when Multi-State skills were added because the state slice was thin. */
  supplemented: boolean;
};

/**
 * Prefer skills aligned to the requested jurisdiction.
 * A thin state slice is filled with Multi-State skills, not the whole catalog.
 */
export function selectByJurisdiction(
  list: LearningComponent[],
  jurisdiction?: string,
  min = 5,
): JurisdictionSelection {
  const jur = jurisdiction?.trim();
  if (!jur || jur === "All") {
    return { components: list, matched: list.length, supplemented: false };
  }
  if (jur === "Multi-State") {
    const filtered = list.filter((c) => matchesJurisdiction(c, jur));
    if (filtered.length >= min) {
      return { components: filtered, matched: filtered.length, supplemented: false };
    }
    return { components: list, matched: filtered.length, supplemented: true };
  }
  const exact = list.filter((c) => hasJurisdiction(c, jur));
  if (exact.length >= min) {
    return { components: exact, matched: exact.length, supplemented: false };
  }
  const filler = list.filter(
    (c) => !exact.includes(c) && matchesJurisdiction(c, "Multi-State"),
  );
  const need = Math.max(min, 7) - exact.length;
  const components = [...exact, ...filler.slice(0, Math.max(need, 0))];
  if (components.length === 0) {
    return { components: list, matched: 0, supplemented: true };
  }
  return { components, matched: exact.length, supplemented: true };
}

export async function getLearningComponentsByGrade(
  grade: string,
  jurisdiction?: string,
): Promise<LearningComponent[]> {
  const selected = await selectLearningComponentsByGrade(grade, jurisdiction);
  return selected.components;
}

export async function selectLearningComponentsByGrade(
  grade: string,
  jurisdiction?: string,
): Promise<JurisdictionSelection> {
  const key = normalizeGrade(grade);
  if (!key) return { components: [], matched: 0, supplemented: false };
  const index = loadIndex();
  const list = index.byGrade[key] ?? [];
  return selectByJurisdiction(list, jurisdiction);
}

export async function getMathIndexStats() {
  const index = loadIndex();
  return {
    builtAt: index.builtAt,
    gradeSummary: index.gradeSummary,
  };
}

export async function getComponentsByIds(
  grade: string,
  ids: string[],
): Promise<LearningComponent[]> {
  const all = await getLearningComponentsByGrade(grade);
  const wanted = new Set(ids);
  const found = all.filter((c) => wanted.has(c.id));
  // if some ids missing from grade filter, scan all grades once
  if (found.length === ids.length) return found;

  // Ids outside this grade: use the all-grade union (complete standards list).
  const byGrade = new Map(found.map((c) => [c.id, c]));
  const union = getStandardIndex().components;
  return ids
    .map((id) => byGrade.get(id) ?? union.get(id))
    .filter(Boolean) as LearningComponent[];
}

/** 32-bit FNV-1a, for seeding. */
function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small deterministic PRNG returning [0, 1). */
function seededRandom(seed: string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stable seed for the diagnostic: same grade + jurisdiction in the same UTC
 * ISO week => same skill selection (so the LLM prompt, and therefore the
 * shared llm cache key, repeats). The selection rotates every week.
 */
export function diagnosticSeed(
  grade: string,
  jurisdiction: string | undefined,
  now: Date = new Date(),
): string {
  // ISO week (UTC)
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
  return `diag-v1|${grade}|${jurisdiction ?? ""}|${d.getUTCFullYear()}-W${week}`;
}

/**
 * Pick the diagnostic skills. With `seed` the choice is deterministic (used
 * by the route so identical requests share one cached LLM response); without
 * it the pool is shuffled with Math.random (legacy behaviour).
 */
export function pickComponentsForDiagnostic(
  components: LearningComponent[],
  count = 7,
  jurisdiction?: string,
  seed?: string,
): LearningComponent[] {
  if (components.length <= count) return [...components];

  const jur = jurisdiction?.trim();
  // Prefer components with standard codes (more concrete skills),
  // and a direct hit on the requested state when one was chosen.
  const scored = components.map((c) => ({
    c,
    score:
      (jur && jur !== "All" && jur !== "Multi-State" && hasJurisdiction(c, jur)
        ? 8
        : 0) +
      (c.relatedStandards.some((s) => s.code) ? 2 : 0) +
      Math.min(c.relatedStandards.length, 3),
  }));
  scored.sort((a, b) => b.score - a.score || a.c.description.localeCompare(b.c.description));

  const top = scored.slice(0, Math.min(scored.length, count * 4));
  // shuffle top pool lightly
  const rand = seed ? seededRandom(seed) : Math.random;
  for (let i = top.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [top[i], top[j]] = [top[j], top[i]];
  }
  return top.slice(0, count).map((x) => x.c);
}

export type StandardIndexEntry = {
  id: string;
  code: string | null;
  description: string;
  gradeLevel: string[];
  jurisdiction: string;
  /** LCs that `supports` this standard (math-index) */
  lcIds: string[];
};

type StandardIndex = {
  standards: Map<string, StandardIndexEntry>;
  components: Map<string, LearningComponent>;
};

let cachedStandardIndex: StandardIndex | null = null;

function standardSortKey(s: RelatedStandard) {
  const ms = (s.jurisdiction || "Multi-State") === "Multi-State" ? 0 : 1;
  return [ms, s.code ? 0 : 1, s.jurisdiction || "", s.code || "", s.id] as const;
}

/** Deterministic order: Multi-State (CCSS) first, coded before uncoded, then code, id. */
export function compareRelatedStandards(a: RelatedStandard, b: RelatedStandard) {
  const ka = standardSortKey(a);
  const kb = standardSortKey(b);
  for (let i = 0; i < ka.length; i++) {
    const x = ka[i];
    const y = kb[i];
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x).localeCompare(String(y), "en", { numeric: true });
  }
  return 0;
}

/**
 * Merge the per-grade copies of each LC. math-index.json stores an LC once
 * per grade with ONLY that grade's standards, so taking the first copy
 * (grade 1 before 4, K last) loses standards. Pure + exported for tests.
 */
export function unionComponents(
  byGrade: Record<string, LearningComponent[]>,
): Map<string, LearningComponent> {
  const merged = new Map<string, { c: LearningComponent; seen: Set<string> }>();
  for (const list of Object.values(byGrade)) {
    for (const c of list) {
      let m = merged.get(c.id);
      if (!m) {
        m = { c: { id: c.id, description: c.description, relatedStandards: [] }, seen: new Set() };
        merged.set(c.id, m);
      }
      for (const s of c.relatedStandards) {
        if (m.seen.has(s.id)) continue;
        m.seen.add(s.id);
        m.c.relatedStandards.push(s);
      }
    }
  }
  const out = new Map<string, LearningComponent>();
  for (const [id, m] of merged) {
    m.c.relatedStandards.sort(compareRelatedStandards);
    out.set(id, m.c);
  }
  return out;
}

/**
 * Reverse index over math-index.json: standard -> supporting LCs, and
 * LC id -> component with the UNION of its standards across all grades.
 * Built once per server instance.
 */
export function getStandardIndex(): StandardIndex {
  if (cachedStandardIndex) return cachedStandardIndex;
  const index = loadIndex();
  const standards = new Map<string, StandardIndexEntry>();
  const components = unionComponents(index.byGrade);
  for (const list of Object.values(index.byGrade)) {
    for (const c of list) {
      for (const s of c.relatedStandards) {
        let e = standards.get(s.id);
        if (!e) {
          e = {
            id: s.id,
            code: s.code ?? null,
            description: s.description,
            gradeLevel: s.gradeLevel ?? [],
            jurisdiction: s.jurisdiction || "Multi-State",
            lcIds: [],
          };
          standards.set(s.id, e);
        }
        if (!e.lcIds.includes(c.id)) e.lcIds.push(c.id);
      }
    }
  }
  cachedStandardIndex = { standards, components };
  return cachedStandardIndex;
}

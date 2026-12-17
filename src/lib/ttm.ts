import { classifyMastery, masteryMean, updateBeta, type BetaParams, prior } from "@/lib/lc-mastery";
import { estimateStudyMinutes } from "@/lib/study-time";

/** T2–T4. Flags default off. Numbers are ranges, not a promise. */

export function ttmEnabled(): boolean {
  const raw = process.env.TTM?.trim().toLowerCase();
  return raw === "on" || raw === "1" || raw === "true";
}

export type Estimate = {
  p10: number;
  p50: number;
  p90: number;
  confidence: "prior" | "low" | "good";
  label: string;
};

function hashSeed(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function nextRand(state: { n: number }): number {
  state.n = Math.imul(state.n ^ (state.n >>> 13), 1274126177) >>> 0;
  return (state.n >>> 0) / 4294967296;
}

/** How many more items until this LC hits the app's mastered rule. Capped at 60. */
export function itemsToMastery(p: BetaParams, seed: number): number {
  let cur = p;
  const rng = { n: seed || 1 };
  for (let k = 0; k < 60; k++) {
    if (classifyMastery(cur) === "mastered") return k;
    const q = masteryMean(cur);
    const pCorrect = q + (0.92 - q) * (1 - Math.pow(0.94, k));
    cur = updateBeta(cur, nextRand(rng) < pCorrect);
  }
  return 60;
}

export function estimateRemaining(input: {
  grade: string;
  lcs: Array<{ id: string; posterior?: BetaParams }>;
  paceMinutes?: number | null;
  seed: string;
}): Estimate {
  const pace = input.paceMinutes && input.paceMinutes > 0 ? input.paceMinutes : null;
  const rngSeed = hashSeed(input.seed);
  const samples: number[] = [];
  for (let i = 0; i < 40; i++) {
    let minutes = 0;
    for (const lc of input.lcs) {
      const posterior = lc.posterior ?? prior();
      if (classifyMastery(posterior) === "mastered") continue;
      const items = itemsToMastery(posterior, rngSeed + i * 17 + lc.id.length);
      const per = pace ?? estimateStudyMinutes({ grade: input.grade, practiceItems: 1 }).low;
      minutes += items * per;
    }
    samples.push(minutes);
  }
  samples.sort((a, b) => a - b);
  const at = (p: number) => samples[Math.min(samples.length - 1, Math.floor(p * samples.length))] ?? 0;
  const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
  const p10 = round5(at(0.1));
  const p50 = round5(at(0.5));
  const p90 = Math.max(p50, round5(at(0.9)));
  const withEvidence = input.lcs.filter((lc) => lc.posterior && lc.posterior.alpha + lc.posterior.beta > 2).length;
  const confidence = pace && withEvidence >= 3 ? "good" : withEvidence > 0 ? "low" : "prior";
  return {
    p10,
    p50,
    p90,
    confidence,
    label: `khoảng ${p10}–${p90} phút`,
  };
}

export type DayPlan = {
  minutesPerDay: number;
  feasible: "ok" | "tight" | "not_feasible";
  studyDays: number;
};

const CAP: Record<string, number> = { "K-2": 15, "3-5": 25, "6-8": 40, "9-12": 60 };

export function planMinutesPerDay(input: {
  remainingP60: number;
  daysLeft: number;
  daysMask?: number;
  gradeBand?: string;
  cap?: number;
}): DayPlan {
  const mask = input.daysMask ?? 0b0111110;
  const studyDays = Math.max(1, Math.floor(input.daysLeft * (bitCount(mask) / 7)));
  const cap = input.cap ?? CAP[input.gradeBand ?? "6-8"] ?? 40;
  const raw = Math.ceil(input.remainingP60 / studyDays / 5) * 5;
  const minutesPerDay = Math.max(5, raw);
  const feasible = minutesPerDay <= cap ? "ok" : minutesPerDay <= cap * 1.3 ? "tight" : "not_feasible";
  return { minutesPerDay, feasible, studyDays };
}

function bitCount(n: number): number {
  let c = 0;
  let x = n;
  while (x) {
    c += x & 1;
    x >>= 1;
  }
  return c;
}

export function clusterFromCode(code: string): string | null {
  const m = /^(\d+|K)\.([A-Z]+)\.([A-Z])\b/i.exec(code.trim());
  if (!m) return null;
  return `${m[1]}.${m[2].toUpperCase()}.${m[3].toUpperCase()}`;
}

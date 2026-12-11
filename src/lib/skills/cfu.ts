import { LlmContentError } from "@/lib/llm-failure";
import { callLlmJson, hasLlmKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";

import type { CfuCheck, CfuItem, CfuRigor } from "@/lib/types/skills";

type LlmCfu = {
  focus?: string;
  rigor?: string;
  items?: Array<{
    id?: string;
    stem?: string;
    type?: string;
    options?: string[];
    correct_answer?: string;
    responseRoutes?: Array<{
      choice?: string;
      reveals?: string;
      nextStep?: string;
    }>;
  }>;
};

function normalizeRigor(value: string | undefined): CfuRigor {
  const v = (value ?? "").toLowerCase();
  if (v === "procedural" || v === "application" || v === "mixed") return v;
  return "conceptual";
}

export async function generateCfuCheck(params: {
  componentId: string;
  skill: string;
  grade: string;
  /** Accepted for callers, but NOT sent to the model (shared-cache privacy). */
  masteryLooksLike?: string | null;
  misconceptionHints?: string[];
}): Promise<CfuCheck> {
  // H4: no template CFU (its "correct" option was always A) — failure is an error.
  if (!hasLlmKey()) throw new LlmContentError("no LLM key");

  try {
    const llm = await callLlmJson<LlmCfu>({
      // Cached across users: the prompt below must stay catalog-only (grade,
      // skill, misconception index). Never add roadmap text (whyNow /
      // masteryLooksLike), scores or any learner/teacher input here.
      cache: true,
      cacheIf: (r) => (r.items ?? []).length > 0,
      system: `You create a Math Check for Understanding (CFU) for ONE learning component.
Pedagogy adapted from Learning Commons k12-check-for-understanding (math):
- 1 to 3 items only (prefer 2)
- Formative: reveal thinking, not a long scored quiz
- Prefer multiple_choice; every distractor maps to a named reasoning pattern
- At least one route = prerequisite gap; one = on-grade confusion
- Student language at grade band (grade 3-5 ~12 words/sentence)
- Asset-based wording: never "weak/behind/failing/can't"
- responseRoutes required for EVERY option including correct
Return ONLY JSON:
{
  "focus":"plain skill focus",
  "rigor":"conceptual|procedural|application|mixed",
  "items":[{
    "id":"cfu1",
    "stem":"...",
    "type":"multiple_choice",
    "options":["A) ...","B) ...","C) ...","D) ..."],
    "correct_answer":"must match one option exactly",
    "responseRoutes":[{"choice":"...","reveals":"...","nextStep":"..."}]
  }]
}`,
      user: JSON.stringify({
        grade: params.grade,
        componentId: params.componentId,
        skill: params.skill,
        misconceptionHints: params.misconceptionHints ?? [],
      }),
    });

    const items: CfuItem[] = (llm.items ?? [])
      .map((it, i) => {
        const type =
          it.type === "short_answer" ? "short_answer" : "multiple_choice";
        const options =
          type === "multiple_choice"
            ? (it.options ?? []).map(String).slice(0, 4)
            : undefined;
        const routes = (it.responseRoutes ?? [])
          .map((r) => ({
            choice: String(r.choice ?? "").trim(),
            reveals: String(r.reveals ?? "").trim(),
            nextStep: String(r.nextStep ?? "").trim(),
          }))
          .filter((r) => r.choice && r.reveals && r.nextStep);

        return {
          id: String(it.id ?? `cfu${i + 1}`),
          stem: String(it.stem ?? "").trim(),
          type,
          options,
          correct_answer: String(it.correct_answer ?? "").trim(),
          responseRoutes: routes,
        } satisfies CfuItem;
      })
      .filter(
        (it) =>
          it.stem &&
          it.correct_answer &&
          it.responseRoutes.length >= 2 &&
          (it.type !== "multiple_choice" || (it.options?.length ?? 0) >= 3),
      );

    if (items.length >= 1) {
      return {
        componentId: params.componentId,
        focus: String(llm.focus ?? params.skill),
        rigor: normalizeRigor(llm.rigor),
        items: items.slice(0, 3),
      };
    }
  } catch (err) {
    logError("CFU LLM failed", err);
  }

  throw new LlmContentError("CFU generation failed");
}

export function matchCfuRoute(
  item: CfuItem,
  answer: string,
): { isCorrect: boolean; route: CfuItem["responseRoutes"][0] | null } {
  const a = answer.trim().toLowerCase().replace(/\s+/g, " ");
  const correct = item.correct_answer.trim().toLowerCase().replace(/\s+/g, " ");
  const isCorrect =
    a === correct ||
    (/^[a-d]$/.test(a) && correct.startsWith(`${a})`)) ||
    item.options?.some(
      (opt) =>
        opt.trim().toLowerCase() === a &&
        opt.trim().toLowerCase() === correct,
    ) === true;

  const route =
    item.responseRoutes.find((r) => {
      const c = r.choice.trim().toLowerCase().replace(/\s+/g, " ");
      return c === a || a === c || (a.length === 1 && c.startsWith(`${a})`));
    }) ??
    (isCorrect
      ? item.responseRoutes.find(
          (r) =>
            r.choice.trim().toLowerCase().replace(/\s+/g, " ") === correct,
        ) ?? null
      : null);

  return { isCorrect, route: route ?? null };
}

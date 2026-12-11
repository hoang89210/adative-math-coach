import { LlmContentError } from "@/lib/llm-failure";
import { callLlmJson, hasLlmKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";

import type { StudySheet } from "@/lib/types/quiz";
import type {
  DiffGroup,
  DiffTier,
  DifferentiationPackage,
} from "@/lib/types/skills";

type LlmDiff = {
  teacherPlanLite?: {
    standardGist?: string;
    flexibleGroupingNote?: string;
    whyThisWorks?: string[];
  };
  tiers?: Array<{
    group?: string;
    level?: string;
    title?: string;
    intro?: string;
    tasks?: Array<{ id?: string; prompt?: string; supportNote?: string }>;
    exitCheck?: string;
    ifYouFinishEarly?: string;
  }>;
};

function asGroup(v: string | undefined, fallback: DiffGroup): DiffGroup {
  if (v === "A" || v === "B" || v === "C") return v;
  return fallback;
}

function asLevel(
  v: string | undefined,
  fallback: DiffTier["level"],
): DiffTier["level"] {
  if (v === "below" || v === "at" || v === "above") return v;
  return fallback;
}

export async function generateDifferentiation(params: {
  componentId: string;
  skill: string;
  grade: string;
  sheet: StudySheet;
}): Promise<DifferentiationPackage> {
  // H4: no template differentiation pack — failure is an error.
  if (!hasLlmKey()) throw new LlmContentError("no LLM key");

  try {
    const llm = await callLlmJson<LlmDiff>({
      system: `You differentiate ONE math study sheet into leveled student practice.
Pedagogy adapted from Learning Commons k12-lesson-differentiation (math):
- Output 1 teacherPlanLite + exactly 3 student tiers Group A/B/C
- A=below (scaffolds UP to grade-level), B=at, C=above extension
- Same skill/standard scope on ALL tiers — do not drop cognitive demand for A
- Same engaging context across tiers when possible; change supports, not the goal
- Student-facing text: no words "tier", "scaffold", "misconception", "below grade", "differentiation"
- Student titles: Group A / Group B / Group C only
- Dense structure: short bullets, 2-4 tasks per group
Return ONLY JSON:
{
  "teacherPlanLite":{
    "standardGist":"...",
    "flexibleGroupingNote":"groups are revisable based on evidence",
    "whyThisWorks":["...","..."]
  },
  "tiers":[{
    "group":"A"|"B"|"C",
    "level":"below"|"at"|"above",
    "title":"Group A",
    "intro":"...",
    "tasks":[{"id":"a1","prompt":"...","supportNote":"optional"}],
    "exitCheck":"...",
    "ifYouFinishEarly":"..."
  }]
}`,
      user: JSON.stringify({
        grade: params.grade,
        skill: params.skill,
        componentId: params.componentId,
        sourceStudySheet: params.sheet,
      }),
    });

    const tiers: DiffTier[] = (llm.tiers ?? [])
      .map((t, i) => {
        const defaults: DiffGroup[] = ["A", "B", "C"];
        const levels: DiffTier["level"][] = ["below", "at", "above"];
        const group = asGroup(t.group, defaults[i] ?? "B");
        const level = asLevel(t.level, levels[i] ?? "at");
        const tasks = (t.tasks ?? [])
          .map((task, j) => ({
            id: String(task.id ?? `${group.toLowerCase()}${j + 1}`),
            prompt: String(task.prompt ?? "").trim(),
            supportNote: task.supportNote
              ? String(task.supportNote).trim()
              : undefined,
          }))
          .filter((task) => task.prompt);
        return {
          group,
          level,
          title: String(t.title ?? `Group ${group}`),
          intro: String(t.intro ?? "").trim(),
          tasks,
          exitCheck: t.exitCheck ? String(t.exitCheck) : undefined,
          ifYouFinishEarly: t.ifYouFinishEarly
            ? String(t.ifYouFinishEarly)
            : undefined,
        } satisfies DiffTier;
      })
      .filter((t) => t.tasks.length >= 1);

    if (tiers.length >= 3) {
      return {
        componentId: params.componentId,
        sourceSheetTitle: params.sheet.title,
        teacherPlanLite: {
          standardGist: String(
            llm.teacherPlanLite?.standardGist ?? params.skill,
          ),
          flexibleGroupingNote: String(
            llm.teacherPlanLite?.flexibleGroupingNote ??
              "Groups are revisable based on evidence.",
          ),
          whyThisWorks: (llm.teacherPlanLite?.whyThisWorks ?? [])
            .map(String)
            .slice(0, 4),
        },
        tiers: tiers.slice(0, 3),
      };
    }
  } catch (err) {
    logError("Differentiate LLM failed", err);
  }

  throw new LlmContentError("differentiation generation failed");
}

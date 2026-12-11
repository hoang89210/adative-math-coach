import { callLlmJson, hasLlmKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";

import type { StudySheet } from "@/lib/types/quiz";
import type { TeacherLesson } from "@/lib/types/skills";

type LlmLesson = {
  title?: string;
  standardGist?: string;
  learningGoal?: string;
  launch?: string;
  exploreKeyTask?: string;
  discuss?: string;
  exit?: string;
  observationLookFors?: string[];
  materials?: string[];
};

function toMarkdown(lesson: Omit<TeacherLesson, "markdown" | "createdAt">) {
  const lines = [
    `# ${lesson.title}`,
    ``,
    `**Grade:** ${lesson.grade}  `,
    `**Skill focus:** ${lesson.skill}`,
    ``,
    `## Standard gist`,
    lesson.standardGist,
    ``,
    `## Learning goal`,
    lesson.learningGoal,
    ``,
    `## Launch`,
    lesson.launch,
    ``,
    `## Explore (key student task)`,
    lesson.exploreKeyTask,
    ``,
    `## Discuss`,
    lesson.discuss,
    ``,
    `## Exit / check`,
    lesson.exit,
    ``,
    `## Observation look-fors`,
    ...lesson.observationLookFors.map((x) => `- ${x}`),
    ``,
    `## Materials`,
    ...lesson.materials.map((x) => `- ${x}`),
    ``,
  ];
  return lines.join("\n");
}

/** Thrown when no usable AI lesson could be produced (no key, LLM error, invalid output). Never replaced by a template. */
export class LlmContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmContentError";
  }
}

export async function generateTeacherLesson(params: {
  componentId: string;
  skill: string;
  grade: string;
  whyNow?: string | null;
  masteryLooksLike?: string | null;
  standardCodes?: string[];
  sheet?: StudySheet | null;
}): Promise<TeacherLesson> {
  // H3: no template lessons — a failure is an error the route reports.
  if (!hasLlmKey()) throw new LlmContentError("no LLM key");

  try {
    const llm = await callLlmJson<LlmLesson>({
      system: `You write a SHORT teacher-ready math lesson outline for ONE skill.
Pedagogy adapted from Learning Commons k12-lesson-plan-creation (math), simplified for web MVP:
- One lesson block (not a multi-day unit)
- Include launch, explore key task, discuss, exit
- Observation look-fors are concrete student behaviors
- Teacher language; classroom-ready; no publisher attribution
Return ONLY JSON:
{
  "title":"...",
  "standardGist":"code or gist",
  "learningGoal":"...",
  "launch":"...",
  "exploreKeyTask":"the key student task, fully stated",
  "discuss":"...",
  "exit":"...",
  "observationLookFors":["...","...","..."],
  "materials":["..."]
}`,
      user: JSON.stringify({
        grade: params.grade,
        skill: params.skill,
        whyNow: params.whyNow ?? null,
        masteryLooksLike: params.masteryLooksLike ?? null,
        standardCodes: params.standardCodes ?? [],
        studySheet: params.sheet
          ? {
              title: params.sheet.title,
              keyIdea: params.sheet.keyIdea,
              example: params.sheet.workedExample,
            }
          : null,
      }),
    });

    const draft = {
      componentId: params.componentId,
      skill: params.skill,
      grade: params.grade,
      title: String(llm.title ?? ""),
      standardGist: String(llm.standardGist ?? ""),
      learningGoal: String(llm.learningGoal ?? ""),
      launch: String(llm.launch ?? ""),
      exploreKeyTask: String(llm.exploreKeyTask ?? ""),
      discuss: String(llm.discuss ?? ""),
      exit: String(llm.exit ?? ""),
      observationLookFors: (llm.observationLookFors ?? [])
        .map(String)
        .filter(Boolean)
        .slice(0, 6),
      materials: (llm.materials ?? [])
        .map(String)
        .filter(Boolean)
        .slice(0, 8),
    };

    if (!draft.exploreKeyTask.trim() || !draft.learningGoal.trim() || !draft.launch.trim()) {
      throw new LlmContentError("unusable lesson output");
    }

    return {
      ...draft,
      markdown: toMarkdown(draft),
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    logError("Teacher lesson LLM failed", err);
    throw err instanceof LlmContentError ? err : new LlmContentError("lesson LLM failed");
  }
}

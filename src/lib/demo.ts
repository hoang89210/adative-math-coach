import type { MasteryApiResponse } from "@/components/LcMasterySection";
import type {
  ComponentResult,
  DiagnosticQuestion,
  DemoDiagnosticTest,
  GradeResult,
  PracticeQuestion,
  Roadmap,
  StudySheet,
} from "@/lib/types/quiz";
import type {
  CfuCheck,
  CfuInterpretation,
  DifferentiationPackage,
} from "@/lib/types/skills";

/**
 * Demo Mode (`/?demo=1`).
 *
 * Everything in demo mode is answered CLIENT-SIDE from the fixed sample sets
 * in `public/demo/demo-grade-{4,7,10}.json`:
 *   - no request reaches an LLM route, so no OpenAI key is needed
 *   - no request reaches a route that writes (sessions, learners, mastery,
 *     practice evidence, cache): the handler below answers locally or refuses
 *   - the only real network calls are the two read-only passthroughs in
 *     DEMO_PASSTHROUGH (standards list / client config), and the sample JSON
 *
 * This module is pure (no React, no DB) so it can be unit tested.
 */

export const DEMO_FLAG_KEY = "amc_demo";
export const DEMO_EVENT = "amc-demo-change";
export const DEMO_BANNER_TEXT = "Demo Mode — sample data, nothing is saved";
export const DEMO_UNAVAILABLE_MESSAGE =
  "This isn't available in Demo Mode — sample data only, nothing is saved.";

export type DemoGradeId = "4" | "7" | "10";
export const DEMO_GRADE_IDS: readonly DemoGradeId[] = ["4", "7", "10"];

/** Map any K-12 grade to the nearest sample set (K-5 -> 4, 6-8 -> 7, 9-12 -> 10). */
export function demoGradeFor(grade: string | number | undefined): DemoGradeId {
  const raw = String(grade ?? "").trim().toLowerCase();
  const n = raw === "k" ? 0 : Number(raw);
  if (!Number.isFinite(n)) return "4";
  if (n <= 5) return "4";
  if (n <= 8) return "7";
  return "10";
}

export function demoSetUrl(id: DemoGradeId): string {
  return `/demo/demo-grade-${id}.json`;
}

export function isDemoSearch(search: string): boolean {
  const v = new URLSearchParams(search).get("demo");
  return v === "1" || v === "true";
}

export function demoSessionId(id: DemoGradeId): string {
  return `demo-${id}`;
}

export function parseDemoSessionId(sessionId: unknown): DemoGradeId | null {
  const m = /^demo-(4|7|10)$/.exec(String(sessionId ?? ""));
  return m ? (m[1] as DemoGradeId) : null;
}

export type DemoSet = {
  schemaVersion: number;
  grade: DemoGradeId;
  label: string;
  jurisdiction: string;
  test: DemoDiagnosticTest;
  /** Extra practice items per learning component (id -> questions). */
  practice: Record<string, PracticeQuestion[]>;
  /**
   * Foundation skills that appear as roadmap steps ("Kiểm tra nhanh nền tảng")
   * but are not part of the 7-item diagnostic: id -> description + quiz items.
   */
  foundations?: Record<
    string,
    { description: string; questions: PracticeQuestion[] }
  >;
  roadmap: Roadmap;
  coverage: unknown;
  mastery: MasteryApiResponse;
  journey: unknown;
};

// ---------------------------------------------------------------- flag (client)

export function isDemoActive(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(DEMO_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDemoActive(on: boolean) {
  if (typeof window === "undefined") return;
  try {
    if (on) window.sessionStorage.setItem(DEMO_FLAG_KEY, "1");
    else window.sessionStorage.removeItem(DEMO_FLAG_KEY);
  } catch {
    // storage disabled — demo simply stays off
  }
  window.dispatchEvent(new Event(DEMO_EVENT));
}

export function subscribeDemo(cb: () => void): () => void {
  window.addEventListener(DEMO_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(DEMO_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

// ------------------------------------------------------------- pure builders

function norm(v: string) {
  return v.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Same matching rules as the real grader (text, option text or letter). */
export function demoAnswerMatches(
  q: { correct_answer: string; options?: string[] },
  answer: string,
): boolean {
  const a = norm(answer);
  const correct = norm(q.correct_answer);
  if (!a) return false;
  if (a === correct) return true;
  if (q.options?.length) {
    const idx = q.options.findIndex((o) => norm(o) === correct);
    if (idx >= 0) {
      const letter = String.fromCharCode(97 + idx);
      if (a === letter || a === `${letter}.`) return true;
    }
  }
  return false;
}

export function gradeDemoAnswers(
  grade: string,
  jurisdiction: string | undefined,
  questions: DiagnosticQuestion[],
  components: Array<{ id: string; description: string }>,
  answers: Array<{ questionId: string; answer: string }>,
): GradeResult {
  const answerMap = new Map(answers.map((a) => [a.questionId, a.answer]));
  const desc = new Map(components.map((c) => [c.id, c.description]));
  const tallies = new Map<string, { correct: number; total: number }>();
  let score = 0;
  for (const q of questions) {
    const ok = demoAnswerMatches(q, answerMap.get(q.id) ?? "");
    if (ok) score += 1;
    const t = tallies.get(q.target_component_id) ?? { correct: 0, total: 0 };
    t.total += 1;
    if (ok) t.correct += 1;
    tallies.set(q.target_component_id, t);
  }
  const byComponent: ComponentResult[] = [...tallies.entries()].map(
    ([componentId, t]) => ({
      componentId,
      description: desc.get(componentId) ?? componentId,
      correct: t.correct,
      total: t.total,
      mastered: t.total > 0 && t.correct === t.total,
    }),
  );
  return {
    grade,
    score,
    total: questions.length,
    percent: questions.length
      ? Math.round((score / questions.length) * 100)
      : 0,
    byComponent,
    weakComponents: byComponent.filter((c) => !c.mastered),
    strongComponents: byComponent.filter((c) => c.mastered),
    jurisdiction,
  };
}

/** Sample roadmap, with a summary line that matches the learner's live score. */
export function buildDemoRoadmap(
  set: DemoSet,
  result: GradeResult | null,
): Roadmap {
  const summary = result
    ? `Demo plan for Grade ${set.grade}: you scored ${result.score}/${result.total} (${result.percent}%). ` +
      `The skill map and the steps below are sample data that show how the coach works.`
    : `Demo plan for Grade ${set.grade}. The skill map and the steps below are sample data that show how the coach works.`;
  return { ...set.roadmap, summary };
}

function describe(set: DemoSet, componentId: string): string | null {
  return (
    set.test.components.find((c) => c.id === componentId)?.description ??
    set.foundations?.[componentId]?.description ??
    null
  );
}

/** Quiz for a skill: the extra practice item(s) plus the diagnostic item(s). */
export function buildDemoPractice(
  set: DemoSet,
  componentId: string,
): PracticeQuestion[] | null {
  const extra = [
    ...(set.practice[componentId] ?? []),
    ...(set.foundations?.[componentId]?.questions ?? []),
  ];
  const fromTest = set.test.questions
    .filter((q) => q.target_component_id === componentId)
    .map(
      (q, i) =>
        ({
          id: `t${i + 1}`,
          question: q.question,
          type: q.type,
          options: q.options,
          correct_answer: q.correct_answer,
          target_component_id: componentId,
          explanation: q.explanation,
        }) satisfies PracticeQuestion,
    );
  const all = [...extra, ...fromTest];
  return all.length ? all : null;
}

export function buildDemoStudySheet(
  set: DemoSet,
  componentId: string,
): StudySheet | null {
  const skill = describe(set, componentId);
  if (!skill) return null;
  const q = buildDemoPractice(set, componentId)?.[0];
  return {
    title: `Study sheet: ${skill}`,
    skillSummary: `Grade ${set.grade} focus — ${skill}`,
    keyIdea: `This skill is about: ${skill}. Read the worked example slowly and say why each step works.`,
    workedExample: {
      problem: q?.question ?? `Try a simple Grade ${set.grade} problem on this skill.`,
      solution: q
        ? `${q.explanation} Answer: ${q.correct_answer}`
        : "1) Restate what you know. 2) Pick a method. 3) Check the answer makes sense.",
    },
    commonMistakes: [
      "Rushing without reading the whole problem",
      "Skipping the check step",
      "Mixing up two ideas that look alike",
    ],
    tryOnYourOwnTips: [
      "Cover the solution and redo the example in your own words",
      "Make up one similar problem and solve it",
      "Explain the key idea to someone in one sentence",
    ],
    encouragement:
      "Demo sample — in the real app this sheet is written for your exact gaps.",
  };
}

export function buildDemoCfu(
  set: DemoSet,
  componentId: string,
): CfuCheck | null {
  const skill = describe(set, componentId);
  const qs = buildDemoPractice(set, componentId);
  if (!skill || !qs) return null;
  return {
    componentId,
    focus: skill,
    rigor: "mixed",
    items: qs.slice(0, 2).map((q, i) => ({
      id: `c${i + 1}`,
      stem: q.question,
      type: q.type,
      options: q.options,
      correct_answer: q.correct_answer,
      responseRoutes: (q.options ?? [q.correct_answer]).map((choice) => ({
        choice,
        reveals:
          choice === q.correct_answer
            ? "Secure understanding of this step."
            : "A common slip — worth a short re-teach.",
        nextStep:
          choice === q.correct_answer
            ? "Try a slightly harder item."
            : "Re-read the worked example, then retry.",
      })),
    })),
  };
}

export function buildDemoDifferentiation(
  set: DemoSet,
  componentId: string,
): DifferentiationPackage | null {
  const skill = describe(set, componentId);
  const qs = buildDemoPractice(set, componentId);
  if (!skill || !qs) return null;
  const sheet = buildDemoStudySheet(set, componentId);
  const base = qs[0];
  const second = qs[1] ?? qs[0];
  return {
    componentId,
    sourceSheetTitle: sheet?.title ?? `Study sheet: ${skill}`,
    teacherPlanLite: {
      standardGist: `Grade ${set.grade} focus — ${skill}`,
      flexibleGroupingNote:
        "Demo sample: groups are flexible — students can move between A, B and C from day to day.",
      whyThisWorks: [
        "Everyone works on the same skill at a pace that fits today.",
        "Support notes scaffold the first step without lowering the goal.",
      ],
    },
    tiers: [
      {
        group: "A",
        level: "below",
        title: "A · Guided start",
        intro: `Build confidence with ${skill} one step at a time.`,
        tasks: [
          {
            id: "a1",
            prompt: `Read this problem and say what is being asked: ${base.question}`,
            supportNote: "Underline the numbers and the question word first.",
          },
          {
            id: "a2",
            prompt: `Solve it step by step. The answer is ${base.correct_answer}; explain why.`,
            supportNote: base.explanation,
          },
        ],
        exitCheck: "Can you tell a partner the first step in your own words?",
      },
      {
        group: "B",
        level: "at",
        title: "B · On target",
        intro: `Practise ${skill} independently.`,
        tasks: [
          { id: "b1", prompt: base.question },
          { id: "b2", prompt: second.question },
        ],
        exitCheck: "Which step would catch a wrong answer?",
        ifYouFinishEarly: "Write one new problem like these and swap with a partner.",
      },
      {
        group: "C",
        level: "above",
        title: "C · Stretch",
        intro: `Go deeper on ${skill}.`,
        tasks: [
          {
            id: "c1",
            prompt: `${second.question} Then explain a common mistake and how to avoid it.`,
          },
          {
            id: "c2",
            prompt: "Create a harder version of this problem and solve it.",
          },
        ],
        exitCheck: "Can you justify each step to someone who disagrees?",
      },
    ],
  };
}

/** Local CFU interpretation (same idea as the server route, no LLM, no store). */
export function interpretDemoCfu(
  cfu: CfuCheck,
  answers: Array<{ itemId: string; answer: string }>,
): CfuInterpretation[] {
  const map = new Map(answers.map((a) => [a.itemId, a.answer]));
  return cfu.items.map((item) => {
    const studentAnswer = map.get(item.id) ?? "";
    const isCorrect = demoAnswerMatches(item, studentAnswer);
    const route =
      item.responseRoutes.find(
        (r) => norm(r.choice) === norm(studentAnswer),
      ) ?? null;
    return {
      itemId: item.id,
      studentAnswer,
      matchedRoute: route,
      isCorrect,
      feedback: route
        ? `${route.reveals} Next: ${route.nextStep}`
        : isCorrect
          ? "You landed on a solid answer. Explain your reasoning once more to lock it in."
          : "Your answer did not match a mapped route. Re-read the stem and try naming the key idea first.",
    };
  });
}

// -------------------------------------------------------------- request router

/** Read-only routes that are allowed to reach the real server in demo mode. */
export const DEMO_PASSTHROUGH = [
  /^\/api\/standards\/(list|categories|jurisdictions)$/,
  /^\/api\/config$/,
];

export type DemoDeps = {
  loadSet: (id: DemoGradeId) => Promise<DemoSet>;
  /** Real fetch, only used for DEMO_PASSTHROUGH GET routes. */
  passthrough?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

let lastDemoResult: GradeResult | null = null;

/** Test-only. */
export function resetDemoStateForTests() {
  lastDemoResult = null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function unavailable(): Response {
  return json({ error: DEMO_UNAVAILABLE_MESSAGE, demo: true }, 403);
}

async function readBody(init?: RequestInit): Promise<Record<string, unknown>> {
  const raw = init?.body;
  if (typeof raw !== "string" || !raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * Answer an `/api/*` request for demo mode. Never writes anything and never
 * calls an LLM route: unknown or write routes are refused with a 403.
 */
export async function handleDemoRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  deps: DemoDeps,
): Promise<Response> {
  const rawUrl =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const url = new URL(rawUrl, "http://demo.local");
  const path = url.pathname;
  const method = (init?.method ?? "GET").toUpperCase();

  if (method === "GET" && DEMO_PASSTHROUGH.some((re) => re.test(path))) {
    if (deps.passthrough) return deps.passthrough(input, init);
    return unavailable();
  }

  const body = method === "POST" ? await readBody(init) : {};
  const sessionId = body.sessionId ?? url.searchParams.get("sessionId");
  const setFor = async (id: DemoGradeId) => deps.loadSet(id);

  if (method === "POST" && path === "/api/diagnostic/generate") {
    const set = await setFor(demoGradeFor(body.grade as string | undefined));
    return json({ ...set.test, jurisdiction: set.jurisdiction, demo: true });
  }

  if (method === "POST" && path === "/api/diagnostic/grade") {
    const id = demoGradeFor(body.grade as string | undefined);
    const set = await setFor(id);
    const questions = Array.isArray(body.questions)
      ? (body.questions as DiagnosticQuestion[])
      : set.test.questions;
    const components = Array.isArray(body.components)
      ? (body.components as Array<{ id: string; description: string }>)
      : set.test.components;
    const answers = Array.isArray(body.answers)
      ? (body.answers as Array<{ questionId: string; answer: string }>)
      : [];
    const result = gradeDemoAnswers(
      set.grade,
      set.jurisdiction,
      questions,
      components,
      answers,
    );
    lastDemoResult = result;
    return json({
      sessionId: demoSessionId(id),
      result,
      coverage: set.coverage,
      lcMasteryStore: "skipped",
      lcIdsDropped: 0,
      demo: true,
    });
  }

  const sid = parseDemoSessionId(sessionId);
  if (!sid) return unavailable();
  const set = await setFor(sid);
  const componentId = String(body.componentId ?? "");

  if (method === "POST" && path === "/api/roadmap") {
    return json({
      sessionId,
      roadmap: buildDemoRoadmap(set, lastDemoResult),
      demo: true,
    });
  }
  if (method === "POST" && path === "/api/mastery") {
    return json({ ...set.mastery, persisted: false, demo: true });
  }
  if (method === "GET" && path === "/api/journey") {
    return json({ ...(set.journey as object), demo: true });
  }
  if (method === "POST" && path === "/api/practice/generate") {
    const questions = buildDemoPractice(set, componentId);
    if (!questions) return unavailable();
    return json({
      sessionId,
      componentId,
      description: describe(set, componentId) ?? "",
      mode: "quiz",
      questions,
      demo: true,
    });
  }
  if (method === "POST" && path === "/api/practice/record") {
    // Grades locally; NOTHING is recorded.
    const questions = buildDemoPractice(set, componentId) ?? [];
    const answers = Array.isArray(body.answers)
      ? (body.answers as Array<{ questionId: string; answer: string }>)
      : [];
    const map = new Map(answers.map((a) => [a.questionId, a.answer]));
    const correct = questions.filter((q) =>
      demoAnswerMatches(q, map.get(q.id) ?? ""),
    ).length;
    return json({
      recorded: false,
      correct,
      total: questions.length,
      demo: true,
    });
  }
  if (method === "POST" && path === "/api/study-sheet/generate") {
    const sheet = buildDemoStudySheet(set, componentId);
    if (!sheet) return unavailable();
    return json({
      sessionId,
      componentId,
      skill: describe(set, componentId),
      sheet,
      cached: false,
      demo: true,
    });
  }
  if (method === "POST" && path === "/api/cfu/generate") {
    const cfu = buildDemoCfu(set, componentId);
    if (!cfu) return unavailable();
    return json({ sessionId, componentId, cfu, cached: false, demo: true });
  }
  if (method === "POST" && path === "/api/cfu/interpret") {
    const cfu = buildDemoCfu(set, componentId);
    if (!cfu) return unavailable();
    const answers = Array.isArray(body.answers)
      ? (body.answers as Array<{ itemId: string; answer: string }>)
      : [];
    return json({
      sessionId,
      componentId,
      focus: cfu.focus,
      interpretations: interpretDemoCfu(cfu, answers),
      demo: true,
    });
  }
  if (method === "POST" && path === "/api/differentiate/generate") {
    const pack = buildDemoDifferentiation(set, componentId);
    if (!pack) return unavailable();
    return json({ sessionId, componentId, pack, cached: false, demo: true });
  }
  return unavailable();
}

const setCache = new Map<DemoGradeId, Promise<DemoSet>>();

/** Fetch (and memoise) a sample set from `public/demo/`. */
export function loadDemoSet(
  id: DemoGradeId,
  fetchImpl: typeof fetch = fetch,
): Promise<DemoSet> {
  let p = setCache.get(id);
  if (!p) {
    p = fetchImpl(demoSetUrl(id)).then((res) => {
      if (!res.ok) throw new Error(`Demo data unavailable (${res.status})`);
      return res.json() as Promise<DemoSet>;
    });
    p.catch(() => setCache.delete(id));
    setCache.set(id, p);
  }
  return p;
}

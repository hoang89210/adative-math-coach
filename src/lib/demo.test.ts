import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import {
  DEMO_GRADE_IDS,
  DEMO_UNAVAILABLE_MESSAGE,
  demoGradeFor,
  demoSessionId,
  gradeDemoAnswers,
  handleDemoRequest,
  isDemoSearch,
  parseDemoSessionId,
  resetDemoStateForTests,
  type DemoGradeId,
  type DemoSet,
} from "./demo";

function readSet(id: DemoGradeId): DemoSet {
  return JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), "public", "demo", `demo-grade-${id}.json`),
      "utf8",
    ),
  );
}

const sets = new Map<DemoGradeId, DemoSet>(
  DEMO_GRADE_IDS.map((id) => [id, readSet(id)]),
);

const realFetch = globalThis.fetch;
let networkCalls: string[] = [];
let savedKeys: Record<string, string | undefined> = {};

before(() => {
  // No OpenAI key anywhere, and ANY network or DB access fails the test.
  savedKeys = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    XAI_API_KEY: process.env.XAI_API_KEY,
    POSTGRES_URL: process.env.POSTGRES_URL,
  };
  delete process.env.OPENAI_API_KEY;
  delete process.env.XAI_API_KEY;
  delete process.env.POSTGRES_URL;
  globalThis.fetch = (async (input: unknown) => {
    networkCalls.push(String(input));
    throw new Error("network is forbidden in demo mode");
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(savedKeys)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const deps = {
  loadSet: async (id: DemoGradeId) => sets.get(id)!,
};

async function call(
  url: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) {
  const res = await handleDemoRequest(
    url,
    {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    deps,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { res, json: (await res.json()) as Record<string, any> };
}

describe("demo helpers", () => {
  test("demoGradeFor maps K-12 onto the 3 sample sets", () => {
    assert.equal(demoGradeFor("K"), "4");
    assert.equal(demoGradeFor("3"), "4");
    assert.equal(demoGradeFor("4"), "4");
    assert.equal(demoGradeFor("5"), "4");
    assert.equal(demoGradeFor("6"), "7");
    assert.equal(demoGradeFor("7"), "7");
    assert.equal(demoGradeFor("8"), "7");
    assert.equal(demoGradeFor("9"), "10");
    assert.equal(demoGradeFor("12"), "10");
    assert.equal(demoGradeFor("nonsense"), "4");
    assert.equal(demoGradeFor(undefined), "4");
  });

  test("isDemoSearch only accepts demo=1 / demo=true", () => {
    assert.equal(isDemoSearch("?demo=1"), true);
    assert.equal(isDemoSearch("?x=2&demo=1"), true);
    assert.equal(isDemoSearch("?demo=true"), true);
    assert.equal(isDemoSearch("?demo=0"), false);
    assert.equal(isDemoSearch(""), false);
  });

  test("demo session ids round-trip and real ids are rejected", () => {
    assert.equal(parseDemoSessionId(demoSessionId("7")), "7");
    assert.equal(parseDemoSessionId("demo-5"), null);
    assert.equal(
      parseDemoSessionId("4f00fb97-8512-4f5a-b0ca-473d34d1e167"),
      null,
    );
    assert.equal(parseDemoSessionId(undefined), null);
  });
});

describe("sample data files", () => {
  for (const id of DEMO_GRADE_IDS) {
    test(`demo-grade-${id}.json is complete and self-consistent`, () => {
      const s = sets.get(id)!;
      assert.equal(s.grade, id);
      assert.ok(s.test.questions.length >= 6);
      const compIds = new Set(s.test.components.map((c) => c.id));
      for (const q of s.test.questions) {
        assert.ok(compIds.has(q.target_component_id));
        assert.equal(q.type, "multiple_choice");
        assert.ok(q.options?.includes(q.correct_answer), `${q.id} answer in options`);
      }
      assert.ok(s.mastery.heatmap.length > 0, "mastery heatmap");
      assert.ok(s.mastery.rootGaps.length > 0, "root gaps");
      assert.ok((s.roadmap.priorities ?? []).length > 0, "roadmap priorities");
      for (const cid of compIds) {
        assert.ok(s.practice[cid]?.length, `practice for ${cid}`);
      }
      // no secrets / real ids baked into a public file
      const raw = JSON.stringify(s);
      assert.doesNotMatch(raw, /sk-[A-Za-z0-9]{10,}/);
      assert.doesNotMatch(raw, /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
    });
  }
});

describe("every roadmap step works in demo (QA BUG-3)", () => {
  for (const id of DEMO_GRADE_IDS) {
    test(`grade ${id}: unique steps; quiz, CFU, study sheet and leveled practice A/B/C all have content`, async () => {
      networkCalls = [];
      const sessionId = demoSessionId(id);
      const road = await call("/api/roadmap", { sessionId });
      const priorities = road.json.roadmap.priorities as Array<{
        order: number;
        componentId: string;
        skill: string;
      }>;
      assert.ok(priorities.length >= 5);
      const ids = priorities.map((p) => p.componentId);
      assert.equal(new Set(ids).size, ids.length, "no duplicate component ids");

      for (const p of priorities) {
        const body = { sessionId, componentId: p.componentId };
        const label = `step ${p.order} (${p.componentId})`;

        const quiz = await call("/api/practice/generate", { ...body, mode: "quiz" });
        assert.equal(quiz.res.status, 200, `quiz ${label}`);
        const qs = quiz.json.questions as Array<{
          id: string;
          question: string;
          options?: string[];
          correct_answer: string;
        }>;
        assert.ok(qs.length >= 1, `quiz items ${label}`);
        for (const q of qs) {
          assert.ok(q.question && q.correct_answer, `quiz item filled ${label}`);
          assert.ok(q.options?.includes(q.correct_answer), `answer in options ${label}`);
        }
        const rec = await call("/api/practice/record", {
          ...body,
          answers: qs.map((q) => ({ questionId: q.id, answer: q.correct_answer })),
        });
        assert.equal(rec.json.correct, qs.length, `quiz check ${label}`);
        assert.equal(rec.json.recorded, false);

        const sheet = await call("/api/study-sheet/generate", body);
        assert.equal(sheet.res.status, 200, `study sheet ${label}`);
        assert.ok(sheet.json.sheet.title && sheet.json.sheet.keyIdea);
        assert.ok(sheet.json.sheet.workedExample.problem);

        const cfu = await call("/api/cfu/generate", body);
        assert.equal(cfu.res.status, 200, `cfu ${label}`);
        const items = cfu.json.cfu.items as Array<{
          id: string;
          stem: string;
          correct_answer: string;
        }>;
        assert.ok(items.length >= 1 && items.every((i) => i.stem));
        const interp = await call("/api/cfu/interpret", {
          ...body,
          answers: items.map((i) => ({ itemId: i.id, answer: i.correct_answer })),
        });
        assert.equal(interp.res.status, 200, `cfu interpret ${label}`);
        assert.ok(
          (interp.json.interpretations as Array<{ isCorrect: boolean }>).every(
            (x) => x.isCorrect,
          ),
        );

        const diff = await call("/api/differentiate/generate", body);
        assert.equal(diff.res.status, 200, `leveled practice ${label}`);
        const tiers = diff.json.pack.tiers as Array<{
          group: string;
          title: string;
          intro: string;
          tasks: Array<{ prompt: string }>;
        }>;
        assert.deepEqual(tiers.map((t) => t.group), ["A", "B", "C"], label);
        for (const t of tiers) {
          assert.ok(t.title && t.intro && t.tasks.length >= 1, `${label} tier ${t.group}`);
          assert.ok(t.tasks.every((x) => x.prompt));
        }
        assert.ok(diff.json.pack.sourceSheetTitle);
      }
      assert.deepEqual(networkCalls, []);
    });
  }
});

describe("demo flow: no key, no network, no DB", () => {
  for (const id of DEMO_GRADE_IDS) {
    test(`full flow for sample grade ${id}`, async () => {
      resetDemoStateForTests();
      networkCalls = [];
      const dbTexts: string[] = [];
      const db = await import("./db/client");
      db.setDbQueryObserverForTests((t) => dbTexts.push(t));
      try {
        const gen = await call("/api/diagnostic/generate", {
          grade: id === "4" ? "3" : id,
          jurisdiction: "Multi-State",
        });
        assert.equal(gen.res.status, 200);
        const test = gen.json as unknown as DemoSet["test"];
        assert.equal(test.grade, id);

        // answer everything correctly except the first question
        const answers = test.questions.map((q, i) => ({
          questionId: q.id,
          answer: i === 0 ? "Z" : q.correct_answer,
        }));
        const graded = await call("/api/diagnostic/grade", {
          grade: test.grade,
          questions: test.questions,
          components: test.components,
          answers,
          learnerId: "should-be-ignored",
        });
        assert.equal(graded.res.status, 200);
        assert.equal(graded.json.sessionId, demoSessionId(id));
        assert.equal(graded.json.result.score, test.questions.length - 1);
        assert.equal(graded.json.result.weakComponents.length, 1);

        const sessionId = graded.json.sessionId;
        const road = await call("/api/roadmap", { sessionId });
        assert.equal(road.res.status, 200);
        assert.match(
          road.json.roadmap.summary,
          new RegExp(`${test.questions.length - 1}/${test.questions.length}`),
        );
        assert.ok(road.json.roadmap.priorities.length > 0);

        const mastery = await call("/api/mastery", { sessionId });
        assert.equal(mastery.json.persisted, false);
        assert.ok(mastery.json.heatmap.length > 0);
        assert.ok(mastery.json.rootGaps.length > 0);

        const compId = test.components[0].id;
        const prac = await call("/api/practice/generate", {
          sessionId,
          componentId: compId,
          mode: "quiz",
        });
        assert.equal(prac.res.status, 200);
        const qs = prac.json.questions as Array<{ id: string; correct_answer: string }>;
        assert.ok(qs.length >= 1);

        const rec = await call("/api/practice/record", {
          sessionId,
          componentId: compId,
          learnerId: "x",
          learnerToken: "y",
          answers: qs.map((q) => ({ questionId: q.id, answer: q.correct_answer })),
        });
        assert.equal(rec.json.recorded, false);
        assert.equal(rec.json.correct, qs.length);
        assert.equal(rec.json.demo, true);

        const sheet = await call("/api/study-sheet/generate", {
          sessionId,
          componentId: compId,
        });
        assert.ok(sheet.json.sheet.title);
        const cfu = await call("/api/cfu/generate", { sessionId, componentId: compId });
        assert.ok(cfu.json.cfu.items.length > 0);
        const journey = await call(
          `/api/journey?sessionId=${sessionId}&grade=${id}`,
        );
        assert.equal(journey.res.status, 200);
      } finally {
        db.setDbQueryObserverForTests(null);
      }
      assert.deepEqual(networkCalls, [], "no network calls at all");
      assert.deepEqual(dbTexts, [], "no DB queries at all");
    });
  }

  test("write / LLM-backed / unknown routes are refused, never sent anywhere", async () => {
    networkCalls = [];
    const attempts: Array<[string, unknown?]> = [
      ["/api/learners", { action: "create", pin: "1234" }],
      ["/api/teacher/session", { sessionId: "demo-4" }],
      ["/api/classroom", { name: "x" }],
      ["/api/differentiate/generate", { sessionId: "real-session", componentId: "c" }],
      ["/api/cfu/interpret", { sessionId: "real-session", componentId: "c", answers: [] }],
      ["/api/lab/evaluate/grade-level", { text: "x" }],
      ["/api/practice/record", { sessionId: "real-session-id", answers: [] }],
      ["/api/mastery", { sessionId: "4f00fb97-8512-4f5a-b0ca-473d34d1e167" }],
      ["/api/study-sheet/generate", { sessionId: "real", componentId: "c" }],
    ];
    for (const [url, body] of attempts) {
      const { res, json } = await call(url, body);
      assert.equal(res.status, 403, url);
      assert.equal(json.error, DEMO_UNAVAILABLE_MESSAGE);
      assert.equal(json.demo, true);
    }
    assert.deepEqual(networkCalls, []);
  });

  test("unknown skill for a demo session is refused (no LLM fallback)", async () => {
    const { res } = await call("/api/practice/generate", {
      sessionId: "demo-4",
      componentId: "not-a-real-component",
    });
    assert.equal(res.status, 403);
  });

  test("only read-only standards/config GETs may pass through to the server", async () => {
    const seen: string[] = [];
    const passthrough = async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response("{}", { status: 200 });
    };
    const d = { ...deps, passthrough };
    const ok = await handleDemoRequest("/api/standards/list?grade=4", undefined, d);
    assert.equal(ok.status, 200);
    const cfg = await handleDemoRequest("/api/config", { method: "GET" }, d);
    assert.equal(cfg.status, 200);
    assert.equal(seen.length, 2);
    // same path with POST, or any other route, never passes through
    for (const [u, m] of [
      ["/api/standards/list", "POST"],
      ["/api/learners", "GET"],
      ["/api/health", "GET"],
      ["/api/diagnostic/generate", "GET"],
    ] as const) {
      const r = await handleDemoRequest(u, { method: m }, d);
      assert.equal(r.status, 403, `${m} ${u}`);
    }
    assert.equal(seen.length, 2);
  });
});

describe("gradeDemoAnswers", () => {
  test("accepts option letters and exact text, rejects blanks", () => {
    const s = sets.get("4")!;
    const q = s.test.questions.slice(0, 3);
    const letterOf = (i: number) => {
      const idx = q[i].options!.indexOf(q[i].correct_answer);
      return String.fromCharCode(97 + idx);
    };
    const r = gradeDemoAnswers("4", "Multi-State", q, s.test.components, [
      { questionId: q[0].id, answer: letterOf(0) },
      { questionId: q[1].id, answer: q[1].correct_answer.toUpperCase() },
      { questionId: q[2].id, answer: "  " },
    ]);
    assert.equal(r.score, 2);
    assert.equal(r.total, 3);
    assert.equal(r.percent, 67);
    assert.equal(r.weakComponents.length, 1);
    assert.equal(r.strongComponents.length, 2);
  });
});

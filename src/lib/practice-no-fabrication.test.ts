import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import {
  resetLlmCacheForTests,
  setLlmCacheStoreForTests,
  type LlmCacheStore,
} from "./llm-cache";
import { isPlaceholderQuiz, parsePracticeQuestions } from "./practice-questions";

/** C2 (audit Dec 11): practice/generate never fabricates; placeholders are never graded. */

const FORBIDDEN = /Quick check|Show you understand|See explanation/;
const SID = "22222222-3333-4444-8555-666666666666";
const CID = "lc-test-1";
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let NextRequest: typeof NextRequestT;
let generate: { POST: (r: NextRequestT) => Promise<Response> };
let record: { POST: (r: NextRequestT) => Promise<Response> };
let mastery: typeof import("./mastery");
let realLcId = "";
const rows = new Map<string, unknown>();
const store: LlmCacheStore = {
  async get(k) {
    return rows.get(k) ?? null;
  },
  async set(k, v) {
    rows.set(k, v);
  },
};
const good = [1, 2, 3, 4].map((n) => ({
  question: `Pick the sum ${n}`,
  type: "multiple_choice",
  options: ["A) 1", "B) 2", "C) 3", "D) 4"],
  correct_answer: "B) 2",
  explanation: "e",
}));
const ok = (questions: unknown[]) =>
  new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions }) } }] }),
    { status: 200 },
  );
const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-openai-api-key": "sk-test0000000000000000000000",
    },
  });

before(async () => {
  for (const k of ["VERCEL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_PRISMA_URL", "OPENAI_API_KEY"]) {
    saved[k] = process.env[k];
  }
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.OPENAI_API_KEY;
  process.env.VERCEL = "1";
  delete process.env.POSTGRES_URL;
  NextRequest = (await import("next/server")).NextRequest;
  generate = await import("../app/api/practice/generate/route");
  record = await import("../app/api/practice/record/route");
  mastery = await import("./mastery");
  const { getStandardIndex } = await import("./data/learning-components");
  realLcId = [...getStandardIndex().components.keys()][0];
  await mastery.saveMastery({
    id: SID,
    createdAt: new Date().toISOString(),
    grade: "4",
    result: {
      grade: "4",
      score: 1,
      total: 7,
      percent: 14,
      byComponent: [{ componentId: CID, description: "Add mixed numbers", correct: 0, total: 1, mastered: false }],
      weakComponents: [],
      strongComponents: [],
    },
  });
  setLlmCacheStoreForTests(store);
});
after(() => {
  globalThis.fetch = realFetch;
  setLlmCacheStoreForTests(null);
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
beforeEach(() => {
  rows.clear();
  resetLlmCacheForTests();
});

describe("practice question parsing / placeholder detection", () => {
  test("invalid items are dropped, ids renumbered, nothing invented", () => {
    const qs = parsePracticeQuestions(
      [
        ...good.slice(0, 2),
        { question: "bad", type: "multiple_choice", options: ["a", "b"], correct_answer: "q" },
        { question: "", correct_answer: "1", type: "short_answer" },
      ],
      CID,
    );
    assert.equal(qs.length, 2);
    assert.deepEqual(qs.map((q) => q.id), ["p1", "p2"]);
    assert.ok(qs.every((q) => q.target_component_id === CID));
  });
  test("legacy placeholder quizzes are recognised", () => {
    assert.equal(isPlaceholderQuiz([{ question: "Quick check 1 (Grade 4): Show you understand — x", correct_answer: "See explanation" }]), true);
    assert.equal(isPlaceholderQuiz([{ question: "2+2?", correct_answer: "4" }]), false);
    assert.equal(isPlaceholderQuiz(undefined), false);
  });
});

describe("POST /api/practice/generate never fabricates", () => {
  async function assertFailure(res: Response, status: number) {
    assert.equal(res.status, status);
    const text = await res.text();
    const json = JSON.parse(text);
    assert.equal(json.questions, undefined);
    assert.equal(json.code, "LLM_UNAVAILABLE");
    assert.equal(json.retryable, true);
    assert.doesNotMatch(text, FORBIDDEN);
    assert.equal(rows.size, 0, "LLM cache untouched");
    // nothing stored on the session either: record must say "generate first"
    assert.equal(await mastery.getCachedQuiz(SID, CID), null);
  }
  const body = { sessionId: SID, componentId: CID, mode: "quiz" };

  test("bad key (401) -> 502, nothing cached or stored", async () => {
    globalThis.fetch = (async () => new Response("bad key", { status: 401 })) as typeof fetch;
    await assertFailure(await generate.POST(post("/api/practice/generate", body)), 502);
  });
  test("timeout -> 502", async () => {
    globalThis.fetch = (async () => {
      throw new DOMException("timed out", "TimeoutError");
    }) as typeof fetch;
    await assertFailure(await generate.POST(post("/api/practice/generate", body)), 502);
  });
  test("fewer than 3 usable items -> 502 (never padded)", async () => {
    globalThis.fetch = (async () => ok(good.slice(0, 2))) as typeof fetch;
    await assertFailure(await generate.POST(post("/api/practice/generate", body)), 502);
  });
  test("success is stored on the session; answers stay server-side for record", async () => {
    globalThis.fetch = (async () => ok(good)) as typeof fetch;
    const res = await generate.POST(post("/api/practice/generate", body));
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.questions.length, 4);
    assert.doesNotMatch(JSON.stringify(json), FORBIDDEN);
    const stored = await mastery.getCachedQuiz(SID, CID);
    assert.equal(stored?.questions.length, 4);
  });
});

describe("POST /api/practice/generate validates componentId (bug 11)", () => {
  test("an id that is neither in the catalog nor in the session -> 400, no LLM call", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return ok(good);
    }) as typeof fetch;
    const res = await generate.POST(
      post("/api/practice/generate", { sessionId: SID, componentId: "made-up-skill-123", skill: "anything", mode: "quiz" }),
    );
    assert.equal(res.status, 400);
    assert.equal(calls, 0, "LLM called for an unknown skill");
    assert.equal(await mastery.getCachedQuiz(SID, "made-up-skill-123"), null, "junk quiz stored on the session");
  });
  test("a catalog id not in this session, or a session id not in the catalog, still works", async () => {
    globalThis.fetch = (async () => ok(good)) as typeof fetch;
    const catalog = await generate.POST(post("/api/practice/generate", { sessionId: SID, componentId: realLcId, skill: "x", mode: "quiz" }));
    assert.equal(catalog.status, 200);
    const inSession = await generate.POST(post("/api/practice/generate", { sessionId: SID, componentId: CID, mode: "quiz" }));
    assert.equal(inSession.status, 200);
  });
});

describe("POST /api/practice/record H1: blank answers", () => {
  test("only blank answers -> 400 NO_ANSWERS; a real answer is graded", async () => {
    globalThis.fetch = (async () => ok(good)) as typeof fetch;
    const { getStandardIndex } = await import("./data/learning-components");
    const lc = [...getStandardIndex().components.keys()][1];
    const sid = "33333333-4444-4555-8666-777777777777";
    await mastery.saveMastery({
      id: sid,
      createdAt: new Date().toISOString(),
      grade: "4",
      result: { grade: "4", score: 0, total: 1, percent: 0, byComponent: [], weakComponents: [], strongComponents: [] },
    });
    const gen = await generate.POST(post("/api/practice/generate", { sessionId: sid, componentId: lc, mode: "quiz" }));
    assert.equal(gen.status, 200);
    const res = await record.POST(
      post("/api/practice/record", {
        sessionId: sid,
        componentId: lc,
        answers: [{ questionId: "p1", answer: "  " }, { questionId: "p2", answer: "" }],
      }),
    );
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, "NO_ANSWERS");
    const ok1 = await record.POST(
      post("/api/practice/record", { sessionId: sid, componentId: lc, answers: [{ questionId: "p1", answer: "B) 2" }] }),
    );
    assert.equal(ok1.status, 200);
    assert.equal((await ok1.json()).correct, 1);
  });
});

describe("POST /api/practice/record refuses placeholder quizzes", () => {
  test("legacy cached placeholder -> 409, no grading", async () => {
    await mastery.cacheQuiz(SID, realLcId, {
      description: "x",
      questions: [
        {
          id: "p1",
          question: "Quick check 1 (Grade 4): Show you understand — x",
          type: "short_answer",
          correct_answer: "See explanation",
          target_component_id: realLcId,
          explanation: "",
        },
      ],
    });
    const res = await record.POST(
      post("/api/practice/record", {
        sessionId: SID,
        componentId: realLcId,
        answers: [{ questionId: "p1", answer: "See explanation" }],
      }),
    );
    assert.equal(res.status, 409);
    const json = await res.json();
    assert.equal(json.code, "QUIZ_PLACEHOLDER");
    assert.equal(json.correct, undefined);
  });
});

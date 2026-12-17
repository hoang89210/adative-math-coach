import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import {
  getLlmCacheStats,
  resetLlmCacheForTests,
  setLlmCacheStoreForTests,
  type LlmCacheStore,
} from "./llm-cache";

/**
 * Privacy audit of the SHARED LLM cache (one row serves every user).
 * A prompt may only be cached when it is built from catalog data
 * (grade, skill description, standards, misconception index) — never from
 * learner-private data (scores, answers, roadmap "whyNow"/"masteryLooksLike"
 * text written from a learner's results) or teacher free text.
 *
 * CACHED (catalog-only prompts):
 *   POST /api/diagnostic/generate   grade, jurisdiction, catalog components
 *   POST /api/practice/generate     grade, catalog skill, mode (not when the
 *                                   skill text came from the client)
 *   POST /api/cfu/generate          grade, catalog skill, misconception index
 * NOT CACHED:
 *   study-sheet, differentiate (route + skill), teacher lesson, teacher prep
 *   (all embed whyNow / masteryLooksLike / studyMoves from the per-session
 *   roadmap, which is written from the learner's results; prep also embeds
 *   the teacher's own turns), roadmap (scores), cfu interpret (student
 *   answers), lab evaluators (user text).
 */

const CACHED_FILES = [
  "src/app/api/diagnostic/generate/route.ts",
  "src/app/api/practice/generate/route.ts",
  "src/lib/skills/cfu.ts",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("LLM cache policy (static audit)", () => {
  test("only the allowlisted catalog-only call sites opt in to the cache", () => {
    const root = process.cwd();
    const optedIn = walk(path.join(root, "src"))
      .filter((f) => {
        const s = fs.readFileSync(f, "utf8");
        // `cache:` inside a callLlmJson({...}) argument object
        return /callLlmJson<[^>]*>\(\{[\s\S]{0,500}?\bcache:\s*(true|resolved|mode|qmode)/.test(s);
      })
      .map((f) => path.relative(root, f).split(path.sep).join("/"))
      .sort();
    assert.deepEqual(optedIn, [...CACHED_FILES].sort());
  });

  test("private-data paths never opt in", () => {
    const mustNot = [
      "src/app/api/study-sheet/generate/route.ts",
      "src/app/api/differentiate/generate/route.ts",
      "src/lib/skills/differentiate.ts",
      "src/lib/skills/lesson-plan.ts",
      "src/lib/skills/lesson-prep.ts",
      "src/app/api/teacher/lesson/generate/route.ts",
      "src/app/api/teacher/prep/route.ts",
      "src/app/api/roadmap/route.ts",
      "src/app/api/cfu/interpret/route.ts",
      "src/lib/lab/grade-level.ts",
      "src/lib/lab/math-alignment.ts",
    ];
    for (const f of mustNot) {
      const s = fs.readFileSync(path.join(process.cwd(), f), "utf8");
      assert.doesNotMatch(s, /\bcache:\s*(true|resolved)/, f);
      assert.doesNotMatch(s, /setLlmCacheRefresh/, f);
    }
  });

  test("cached prompts do not reference roadmap or learner fields", () => {
    for (const f of CACHED_FILES) {
      const s = fs.readFileSync(path.join(process.cwd(), f), "utf8");
      const m = /user: JSON\.stringify\(\{([\s\S]*?)\}\),/.exec(s);
      assert.ok(m, `${f} has a user prompt`);
      assert.doesNotMatch(
        m[1],
        /masteryLooksLike|whyNow|studyMoves|learner|answers|percent|score|correct\b|studySheet|turns/i,
        f,
      );
    }
  });
});

// ------------------------------------------------------------ behaviour tests

const PRIVATE = "Alice Nguyen scored 1 of 7 and wrote: my teacher Ms Tran hates me";

type Handler = (req: NextRequestT) => Promise<Response>;
let NextRequest: typeof NextRequestT;
let practice: { POST: Handler };
let cfu: { POST: Handler };
let sheet: { POST: Handler };
let saveMastery: typeof import("./mastery").saveMastery;
const realFetch = globalThis.fetch;
let prompts: string[] = [];
const saved: Record<string, string | undefined> = {};

function countingStore() {
  const rows = new Map<string, unknown>();
  const calls = { get: 0, set: 0 };
  const store: LlmCacheStore = {
    async get(k) {
      calls.get += 1;
      return rows.get(k) ?? null;
    },
    async set(k, v) {
      calls.set += 1;
      rows.set(k, v);
    },
  };
  return { store, calls, rows };
}

const SID = "11111111-2222-4333-8444-555555555555";
const CID = "lc-test-1";
let catalogLc = "";
const catalogLcNotInSession = () => catalogLc;

before(async () => {
  for (const k of ["VERCEL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_PRISMA_URL", "OPENAI_API_KEY"]) {
    saved[k] = process.env[k];
  }
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.OPENAI_API_KEY;
  process.env.VERCEL = "1"; // tmp-fs session store, nothing written under the repo
  delete process.env.POSTGRES_URL; // sessions -> tmp-fs; the cache store is faked below
  NextRequest = (await import("next/server")).NextRequest;
  practice = await import("../app/api/practice/generate/route");
  cfu = await import("../app/api/cfu/generate/route");
  sheet = await import("../app/api/study-sheet/generate/route");
  ({ saveMastery } = await import("./mastery"));
  catalogLc = (await import("./data/learning-components")).getStandardIndex().components.keys().next().value as string;
  await saveMastery({
    id: SID,
    createdAt: new Date().toISOString(),
    grade: "4",
    result: {
      grade: "4",
      score: 1,
      total: 7,
      percent: 14,
      byComponent: [
        { componentId: CID, description: "Add mixed numbers", correct: 0, total: 1, mastered: false },
      ],
      weakComponents: [],
      strongComponents: [],
    },
    roadmap: {
      summary: PRIVATE,
      priorities: [
        {
          order: 1,
          componentId: CID,
          skill: "Add mixed numbers",
          whyNow: PRIVATE,
          masteryLooksLike: PRIVATE,
          studyMoves: [PRIVATE],
          dependsOn: [],
          priority: "high",
          standardCodes: [],
        },
      ],
    },
  });
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
    prompts.push(String(init?.body ?? ""));
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                questions: [1, 2, 3].map((n) => ({
                  question: `Q${n}?`,
                  type: "short_answer",
                  correct_answer: "x",
                  explanation: "e",
                })),
                title: "t",
                keyIdea: "idea",
                workedExample: { problem: "1+1", solution: "2" },
                focus: "f",
                rigor: "mixed",
                items: [
                  {
                    id: "cfu1",
                    stem: "1+1?",
                    type: "multiple_choice",
                    options: ["A) 1", "B) 2", "C) 3", "D) 4"],
                    correct_answer: "B) 2",
                    responseRoutes: [
                      { choice: "A) 1", reveals: "r", nextStep: "n" },
                      { choice: "B) 2", reveals: "r", nextStep: "n" },
                    ],
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;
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
  prompts = [];
  resetLlmCacheForTests();
});

const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-openai-api-key": "sk-test0000000000000000000000",
    },
  });

describe("LLM cache policy (behaviour)", () => {
  test("practice/generate: catalog-only prompt, cached and shared", async () => {
    const { store, calls } = countingStore();
    setLlmCacheStoreForTests(store);
    const body = { sessionId: SID, componentId: CID, mode: "quiz", refresh: false };
    const r1 = await practice.POST(post("/api/practice/generate", body));
    assert.equal(r1.status, 200);
    assert.equal(prompts.length, 1);
    assert.ok(!prompts[0].includes("Alice"), "no learner text in the prompt");
    assert.ok(!prompts[0].includes("Ms Tran"));
    assert.ok(!/whyNow|masteryLooksLike/.test(prompts[0]));
    assert.equal(calls.set, 1, "stored in the shared cache");
    // same skill from another session -> served from cache, no second model call
    const SID2 = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const rec = await (await import("./mastery")).loadMastery(SID);
    await saveMastery({ ...rec!, id: SID2 });
    const r2 = await practice.POST(
      post("/api/practice/generate", { ...body, sessionId: SID2 }),
    );
    assert.equal(r2.status, 200);
    assert.equal(prompts.length, 1, "second session reused the cache");
    assert.equal(getLlmCacheStats().hits, 1);
  });

  test("practice/generate: client-supplied skill text is never cached", async () => {
    const { store, calls } = countingStore();
    setLlmCacheStoreForTests(store);
    const r = await practice.POST(
      post("/api/practice/generate", {
        sessionId: SID,
        // a real catalog skill that is not in this session (bug 11: made-up ids are refused)
        componentId: catalogLcNotInSession(),
        skill: "free text typed by a user",
        mode: "quiz",
      }),
    );
    assert.equal(r.status, 200);
    assert.equal(prompts.length, 1);
    assert.deepEqual(calls, { get: 0, set: 0 });
  });

  test("cfu/generate: roadmap text is not sent to the model", async () => {
    const { store } = countingStore();
    setLlmCacheStoreForTests(store);
    const r = await cfu.POST(
      post("/api/cfu/generate", { sessionId: SID, componentId: CID, refresh: true }),
    );
    assert.equal(r.status, 200);
    assert.equal(prompts.length, 1);
    assert.ok(!prompts[0].includes("Alice"));
    assert.ok(!prompts[0].includes("Ms Tran"));
    assert.ok(!/whyNow|masteryLooksLike/.test(prompts[0]));
  });

  test("study-sheet/generate: never touches the shared cache", async () => {
    const { store, calls } = countingStore();
    setLlmCacheStoreForTests(store);
    const r = await sheet.POST(
      post("/api/study-sheet/generate", {
        sessionId: SID,
        componentId: CID,
        refresh: true,
      }),
    );
    assert.equal(r.status, 200);
    assert.equal(prompts.length, 1);
    // this prompt DOES carry roadmap text, which is exactly why it is not cached
    assert.ok(prompts[0].includes("Alice"));
    assert.deepEqual(calls, { get: 0, set: 0 });
  });
});

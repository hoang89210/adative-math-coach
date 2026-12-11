import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";

/** H2 (audit Dec 11 / Nga H-2): a failed study sheet is a 502/503, never a cached template. */
const SID = "44444444-5555-4666-8777-888888888888";
const CID = "lc-test-1";
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let NextRequest: typeof NextRequestT;
let route: { POST: (r: NextRequestT) => Promise<Response> };
let mastery: typeof import("./mastery");

before(async () => {
  for (const k of ["VERCEL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_PRISMA_URL", "OPENAI_API_KEY"]) saved[k] = process.env[k];
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.OPENAI_API_KEY;
  process.env.VERCEL = "1";
  delete process.env.POSTGRES_URL;
  NextRequest = (await import("next/server")).NextRequest;
  route = await import("../app/api/study-sheet/generate/route");
  mastery = await import("./mastery");
  await mastery.saveMastery({
    id: SID,
    createdAt: new Date().toISOString(),
    grade: "4",
    result: {
      grade: "4", score: 1, total: 7, percent: 14,
      byComponent: [{ componentId: CID, description: "Add mixed numbers", correct: 0, total: 1, mastered: false }],
      weakComponents: [], strongComponents: [],
    },
  });
});
after(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const post = () =>
  new NextRequest("http://localhost/api/study-sheet/generate", {
    method: "POST",
    body: JSON.stringify({ sessionId: SID, componentId: CID, skill: "Add mixed numbers" }),
    headers: { "content-type": "application/json", "x-openai-api-key": "sk-test0000000000000000000000" },
  });
const llm = (content: unknown) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 })) as typeof fetch;

test("LLM failure -> 502, nothing cached, no template text", async () => {
  globalThis.fetch = (async () => new Response("bad key", { status: 401 })) as typeof fetch;
  const res = await route.POST(post());
  assert.equal(res.status, 502);
  const text = await res.text();
  assert.doesNotMatch(text, /Think of a simple Grade|Study sheet:/);
  assert.equal(JSON.parse(text).retryable, true);
  assert.equal(await mastery.getCachedStudySheet(SID, CID), null);
});

test("unusable output (missing worked example) -> 502, not padded with template text", async () => {
  globalThis.fetch = llm({ title: "t", keyIdea: "idea only" });
  const res = await route.POST(post());
  assert.equal(res.status, 502);
  assert.equal(await mastery.getCachedStudySheet(SID, CID), null);
});

test("valid output is returned and cached", async () => {
  globalThis.fetch = llm({
    title: "Adding mixed numbers",
    skillSummary: "s",
    keyIdea: "Add wholes, then fractions.",
    workedExample: { problem: "1 1/2 + 2 1/2", solution: "1+2=3, 1/2+1/2=1, total 4" },
    commonMistakes: ["forgetting to regroup"],
    tryOnYourOwnTips: ["draw a bar"],
    encouragement: "You can do it",
  });
  const res = await route.POST(post());
  assert.equal(res.status, 200);
  assert.equal((await res.json()).sheet.keyIdea, "Add wholes, then fractions.");
  assert.ok(await mastery.getCachedStudySheet(SID, CID));
});

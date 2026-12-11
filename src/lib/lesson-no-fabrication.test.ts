import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";

/** H3 (audit Dec 11 / Nga H-2): no template lessons; classroom focus-lesson needs a key. */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN", "OPENAI_API_KEY"]) {
  delete process.env[v];
}
const realFetch = globalThis.fetch;
let NextRequest: typeof NextRequestT;
let lessonPlan: typeof import("./skills/lesson-plan");
let classroom: { POST: (r: NextRequestT) => Promise<Response> };
const params = { componentId: "lc-1", skill: "Add mixed numbers", grade: "4" };

before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  lessonPlan = await import("./skills/lesson-plan");
  classroom = await import("../app/api/classroom/route");
});
after(() => {
  globalThis.fetch = realFetch;
});

const llm = (content: unknown) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 })) as typeof fetch;

async function withKey<T>(fn: () => Promise<T>): Promise<T> {
  const { withLlmRequestKey } = await import("./llm");
  const req = new Request("http://x", { headers: { "x-openai-api-key": "sk-test0000000000000000000000" } });
  return withLlmRequestKey(req, fn);
}

test("no key -> LlmContentError (never a template lesson)", async () => {
  await assert.rejects(() => lessonPlan.generateTeacherLesson(params), lessonPlan.LlmContentError);
});

test("LLM error and unusable output -> LlmContentError", async () => {
  globalThis.fetch = (async () => new Response("quota", { status: 429 })) as typeof fetch;
  await assert.rejects(() => withKey(() => lessonPlan.generateTeacherLesson(params)), lessonPlan.LlmContentError);
  globalThis.fetch = llm({ title: "only a title" });
  await assert.rejects(() => withKey(() => lessonPlan.generateTeacherLesson(params)), lessonPlan.LlmContentError);
});

test("valid output -> real lesson, no template text", async () => {
  globalThis.fetch = llm({
    title: "Mixed numbers",
    standardGist: "4.NF",
    learningGoal: "Add mixed numbers",
    launch: "Show 1 1/2 + 1 1/2",
    exploreKeyTask: "Add 2 3/4 and 1 1/4 with a model",
    discuss: "Compare strategies",
    exit: "Solve 3 1/2 + 2 1/2",
    observationLookFors: ["regroups"],
    materials: ["fraction strips"],
  });
  const lesson = await withKey(() => lessonPlan.generateTeacherLesson(params));
  assert.equal(lesson.learningGoal, "Add mixed numbers");
  assert.match(lesson.markdown, /Mixed numbers/);
});

test("classroom focus-lesson without a key -> 401, nothing generated or saved", async () => {
  const res = await classroom.POST(
    new NextRequest("http://localhost/api/classroom", {
      method: "POST",
      body: JSON.stringify({ action: "focus-lesson", teacherCode: "TCH-AAAAAAAA" }),
      headers: { "content-type": "application/json", "x-real-ip": "203.0.113.77" },
    }),
  );
  assert.equal(res.status, 401);
  assert.equal((await res.json()).markdown, undefined);
});

import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { issueLearnerToken } from "./learner-token";
import { getStandardIndex } from "./data/learning-components";
import { sealScaffoldKeys } from "./scaffold-key";

/** N7/N8 (REPORT2): scaffolding/record validation, rate limit, bounded memory. */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}
const LEARNER = "3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5c";
let NextRequest: typeof NextRequestT;
let route: typeof import("../app/api/scaffolding/record/route");
let store: typeof import("./scaffold-store");
before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  route = await import("../app/api/scaffolding/record/route");
  store = await import("./scaffold-store");
});
const post = (body: unknown, ip = "198.51.100.60") =>
  new NextRequest("http://localhost/api/scaffolding/record", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": ip },
  });

const stepKey = () =>
  sealScaffoldKeys({
    workedExample: { problem: "x + 5 = 11", solution: "x = 6" },
    steps: [
      { stepId: 1, instruction: "Subtract 5", hint: "both sides", expected: "6" },
      { stepId: 2, instruction: "Check", hint: "plug in", expected: "11" },
    ],
  } as never).stepKey as string;

test("bug 11: the result is graded on the server, never taken from the client", async () => {
  const learnerId = "3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a11";
  const learnerToken = issueLearnerToken(learnerId);
  const componentId = [...getStandardIndex().components.keys()][1] as string;
  const key = stepKey();
  // client claims "correct" for a wrong answer
  const lie = await route.POST(post({ learnerId, learnerToken, componentId, stepKey: key, stepId: 1, answer: "5", result: "correct" }, "198.51.100.70"));
  assert.equal(lie.status, 200);
  assert.equal(((await lie.json()) as { correct?: boolean }).correct, false);
  // an equivalent right answer is recorded correct
  const ok = await route.POST(post({ learnerId, learnerToken, componentId, stepKey: key, stepId: 2, answer: "11.0", result: "wrong" }, "198.51.100.70"));
  assert.equal(ok.status, 200);
  const attempts = await store.loadStepAttempts(learnerId, componentId);
  const byStep = new Map(attempts.map((a) => [a.stepId, a.result]));
  assert.equal(byStep.get(1), "wrong", "client-claimed result was stored");
  assert.equal(byStep.get(2), "correct");
  // no / forged key -> nothing recorded
  assert.equal((await route.POST(post({ learnerId, learnerToken, componentId, stepId: 1, answer: "6", result: "correct" }, "198.51.100.70"))).status, 400);
  assert.equal((await route.POST(post({ learnerId, learnerToken, componentId, stepKey: "s1.a.b.c", stepId: 1, answer: "6" }, "198.51.100.70"))).status, 400);
});

test("stepId and componentId are validated; unauthenticated is 401", async () => {
  const learnerToken = issueLearnerToken(LEARNER);
  const componentId = [...getStandardIndex().components.keys()][0] as string;
  const base = { learnerId: LEARNER, learnerToken, componentId, stepKey: stepKey(), answer: "6" };
  assert.equal((await route.POST(post({ ...base, stepId: 1 }))).status, 200);
  for (const stepId of [0, -1, 1.5, 9999, "x", 7]) {
    assert.equal((await route.POST(post({ ...base, stepId }))).status, 400, String(stepId));
  }
  assert.equal((await route.POST(post({ ...base, stepId: 1, componentId: "not-a-real-component" }))).status, 400);
  assert.equal((await route.POST(post({ ...base, learnerToken: "bad", stepId: 1 }))).status, 401);
});

test("record is rate limited per learner (429)", async () => {
  const learnerToken = issueLearnerToken(LEARNER);
  const componentId = [...getStandardIndex().components.keys()][0] as string;
  let last = 0;
  const key = stepKey();
  for (let i = 0; i < route.SCAFFOLD_RATE_LIMIT_PER_LEARNER + 5; i++) {
    last = (await route.POST(post({ learnerId: LEARNER, learnerToken, componentId, stepKey: key, stepId: 1, answer: "5" }, "198.51.100.61"))).status;
    if (last === 429) break;
  }
  assert.equal(last, 429);
});

test("in-memory history is bounded", async () => {
  for (let i = 0; i < store.SCAFFOLD_MEMORY_MAX + 50; i++) {
    await store.recordStepAttempt({ learnerId: LEARNER, componentId: "c" + (i % 3), stepId: 1, result: "correct", usedHint: false });
  }
  let total = 0;
  for (const c of ["c0", "c1", "c2"]) total += (await store.loadStepAttempts(LEARNER, c)).length;
  assert.ok(total <= store.SCAFFOLD_MEMORY_MAX, "kept " + total);
});

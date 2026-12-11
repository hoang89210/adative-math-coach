import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { issueLearnerToken } from "./learner-token";

/** N4 (REPORT2): /api/tutor/ask needs a learner token and is rate limited. */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}
process.env.DEEPTUTOR_URL = "http://127.0.0.1:1";
const LEARNER = "3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
let NextRequest: typeof NextRequestT;
let route: typeof import("../app/api/tutor/ask/route");
before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  route = await import("../app/api/tutor/ask/route");
});
const sheet = { title: "t", keyIdea: "k" };
const post = (body: unknown, ip: string) =>
  new NextRequest("http://localhost/api/tutor/ask", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": ip },
  });

test("no learner / forged token -> 401, the tutor service is never called", async () => {
  for (const extra of [{}, { learnerId: LEARNER }, { learnerId: LEARNER, learnerToken: "v1.9999999999.forged" }, { learnerId: "nope", learnerToken: "x" }]) {
    const res = await route.POST(post({ question: "why?", sheet, ...extra }, "198.51.100.50"));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, "SIGN_IN_REQUIRED");
  }
});

test("a signed-in learner is rate limited (429 + Retry-After)", async () => {
  const learnerToken = issueLearnerToken(LEARNER);
  let last: Response | null = null;
  for (let i = 0; i <= route.TUTOR_RATE_LIMIT_PER_LEARNER; i++) {
    last = await route.POST(post({ question: "why?", sheet, learnerId: LEARNER, learnerToken }, "198.51.100.51"));
    if (i < route.TUTOR_RATE_LIMIT_PER_LEARNER) {
      assert.notEqual(last.status, 429, "request " + i);
      assert.notEqual(last.status, 401);
    }
  }
  assert.equal(last?.status, 429);
  assert.ok(last?.headers.get("retry-after"));
});

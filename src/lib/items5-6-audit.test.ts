import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { POST as reportPost } from "@/app/api/question/report/route";
import { POST as goalsPost } from "@/app/api/goals/route";
import { issueLearnerToken, resetLearnerTokenKeyForTests } from "./learner-token.ts";
import { issueParentSetupToken } from "./parent-pin.ts";
import { sealAnswerKey } from "./answer-key.ts";

describe("PR #17 audit fixes: Items 5 & 6", () => {
  it("Item 5: /api/question/report returns 404 when QBANK_MODE is off, accepts valid reason when on", async () => {
    const prev = process.env.QBANK_MODE;
    delete process.env.QBANK_MODE;
    try {
      const key = sealAnswerKey(
        "8",
        [
          {
            id: "q1",
            question: "What is 2 + 2?",
            type: "multiple_choice",
            options: ["A) 3", "B) 4", "C) 5", "D) 6"],
            correct_answer: "B) 4",
            target_component_id: "lc1",
            explanation: "2 + 2 = 4.",
          },
        ],
        Date.now(),
        { q1: "11111111-1111-4111-8111-111111111111" },
      );

      const offReq = new NextRequest("http://localhost/api/question/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answerKey: key, questionId: "q1", reason: "wrong_answer" }),
      });
      const offRes = await reportPost(offReq);
      assert.equal(offRes.status, 404);

      process.env.QBANK_MODE = "on";
      const onReq = new NextRequest("http://localhost/api/question/report", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.55" },
        body: JSON.stringify({ answerKey: key, questionId: "q1", reason: "typo" }),
      });
      const onRes = await reportPost(onReq);
      assert.equal(onRes.status, 204);
    } finally {
      if (prev === undefined) delete process.env.QBANK_MODE;
      else process.env.QBANK_MODE = prev;
    }
  });

  it("Item 5: study-sheet fallback and /test Report button are gated behind QBANK_MODE=on and send real reason", () => {
    const sheetRoute = readFileSync("src/app/api/study-sheet/generate/route.ts", "utf8");
    assert.match(sheetRoute, /qbankMode\(request\.headers\)\s*===\s*"on"/);

    const testPage = readFileSync("src/app/test/page.tsx", "utf8");
    assert.match(testPage, /qbankOn\s*&&/);
    assert.match(testPage, /reason:\s*reportReason/);
    assert.doesNotMatch(testPage, /reason:\s*"unclear"/);

    const reportRoute = readFileSync("src/app/api/question/report/route.ts", "utf8");
    assert.match(reportRoute, /reports_count\s*=\s*reports_count\s*\+\s*1/);
    assert.match(reportRoute, /learner_id,\s*session_id,\s*reason/);
  });

  it("Item 6: parent-pin has no hardcoded pepper; /api/goals blocks learnerToken from setting PIN first and rate-limits PIN attempts", async () => {
    const pinSrc = readFileSync("src/lib/parent-pin.ts", "utf8");
    assert.doesNotMatch(pinSrc, /"amc-parent-pin"/);

    const prevSecret = process.env.AMC_LEARNER_TOKEN_SECRET;
    process.env.AMC_LEARNER_TOKEN_SECRET = "test-item6-secret-0123456789abcdef";
    resetLearnerTokenKeyForTests();
    try {
      const learnerId = "22222222-2222-4222-8222-222222222222";
      const learnerToken = issueLearnerToken(learnerId);

      // 1. Plain learnerToken trying to set a parentPin first -> 403
      const blockedReq = new NextRequest("http://localhost/api/goals", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.61" },
        body: JSON.stringify({
          action: "set",
          learnerId,
          learnerToken,
          standardCode: "8.EE.B.5",
          deadline: "2027-06-01",
          parentPin: "4321",
        }),
      });
      const blockedRes = await goalsPost(blockedReq);
      assert.equal(blockedRes.status, 403);

      // 2. Repeated PIN attempts hit dedicated PIN rate limit (max 5 per learner)
      let got429 = false;
      for (let i = 0; i < 6; i++) {
        const req = new NextRequest("http://localhost/api/goals", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.62" },
          body: JSON.stringify({
            action: "set",
            learnerId,
            learnerToken,
            standardCode: "8.EE.B.5",
            deadline: "2027-06-01",
            parentPin: "9999",
          }),
        });
        const res = await goalsPost(req);
        if (res.status === 429) {
          got429 = true;
          break;
        }
      }
      assert.equal(got429, true, "expected dedicated PIN rate limit 429");

      // 3. Valid parentSetupToken is accepted on a fresh learner
      const learner2 = "33333333-3333-4333-8333-333333333333";
      const tok2 = issueLearnerToken(learner2);
      const setupTok2 = issueParentSetupToken(learner2);
      assert.ok(setupTok2);
      const okReq = new NextRequest("http://localhost/api/goals", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.63" },
        body: JSON.stringify({
          action: "set",
          learnerId: learner2,
          learnerToken: tok2,
          parentSetupToken: setupTok2,
          standardCode: "8.EE.B.5",
          deadline: "2027-06-01",
          parentPin: "4321",
        }),
      });
      const okRes = await goalsPost(okReq);
      assert.notEqual(okRes.status, 403);
    } finally {
      if (prevSecret === undefined) delete process.env.AMC_LEARNER_TOKEN_SECRET;
      else process.env.AMC_LEARNER_TOKEN_SECRET = prevSecret;
      resetLearnerTokenKeyForTests();
      rmSync("data/learner-extras/33333333-3333-4333-8333-333333333333.json", { force: true });
    }
  });
});

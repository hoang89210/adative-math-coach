import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { sealAnswerKey } from "./answer-key";

/**
 * Route-level regression: the diagnostic grader and the practice grader accept
 * equivalent answers ("6.0" for 6, "0.5" for 1/2) and never read "1,5" as 15.
 * No database (local-fs + in-memory stores); own process.
 */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}

type Handler = (req: NextRequestT) => Promise<Response>;
let NextRequest: typeof NextRequestT;
let grade: { POST: Handler };
let practiceRecord: { POST: Handler };
let mastery: typeof import("./mastery");
let realLc: string;

before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  grade = await import("../app/api/diagnostic/grade/route");
  practiceRecord = await import("../app/api/practice/record/route");
  mastery = await import("./mastery");
  const { getStandardIndex } = await import("./data/learning-components");
  realLc = getStandardIndex().components.keys().next().value as string;
});

let ipSeq = 0;
const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-real-ip": `203.0.113.${++ipSeq}` },
  });

const shortQ = (id: string, correct: string) => ({
  id,
  question: "?",
  type: "short_answer" as const,
  correct_answer: correct,
  target_component_id: realLc,
  explanation: "",
});

describe("graders accept equivalent answers (Western number format)", () => {
  test("diagnostic grade: 6.0 = 6, 0.5 = 1/2, x = 6 = 6; 1,5 is not 15", async () => {
    const questions = [shortQ("q1", "6"), shortQ("q2", "1/2"), shortQ("q3", "6"), shortQ("q4", "15")];
    const res = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "4",
        questions,
        answerKey: sealAnswerKey("4", questions),
        answers: [
          { questionId: "q1", answer: "6.0" },
          { questionId: "q2", answer: "0.5" },
          { questionId: "q3", answer: "x = 6" },
          { questionId: "q4", answer: "1,5" },
        ],
      }),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { result: { score: number; total: number } };
    assert.equal(body.result.total, 4);
    assert.equal(body.result.score, 3);
  });

  test("practice record: equivalent forms are graded correct, 1,5 is not 15", async () => {
    const sessionId = randomUUID();
    await mastery.saveMastery({
      id: sessionId,
      createdAt: new Date().toISOString(),
      grade: "4",
      result: {
        grade: "4",
        score: 0,
        total: 0,
        percent: 0,
        byComponent: [],
        weakComponents: [],
        strongComponents: [],
      } as never,
    });
    await mastery.cacheQuiz(sessionId, realLc, {
      description: "test skill",
      questions: [
        { ...shortQ("p1", "6"), question: "3+3?" },
        { ...shortQ("p2", "1/2"), question: "half?" },
        { ...shortQ("p3", "15"), question: "10+5?" },
      ],
    });
    const res = await practiceRecord.POST(
      post("/api/practice/record", {
        sessionId,
        componentId: realLc,
        answers: [
          { questionId: "p1", answer: "6.0" },
          { questionId: "p2", answer: "0.5" },
          { questionId: "p3", answer: "1,5" },
        ],
      }),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { correct: number; total: number };
    assert.equal(body.total, 3);
    assert.equal(body.correct, 2);
  });
});

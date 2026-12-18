import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import {
  ANSWER_KEY_TTL_SEC,
  openAnswerKey,
  publicQuestion,
  sealAnswerKey,
} from "./answer-key";
import type { DiagnosticQuestion } from "./types/quiz";

/** C3 (audit Dec 11): the answer key stays on the server; grade never trusts the client. */

for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}

const qs: DiagnosticQuestion[] = Array.from({ length: 7 }, (_, i) => ({
  id: `q${i + 1}`,
  question: `Fixture item number ${i}: choose the option marked C.`,
  type: "multiple_choice" as const,
  options: ["A) 0", "B) 1", "C) 2", "D) 3"],
  correct_answer: "C) 2",
  target_component_id: `lc-${i}`,
  explanation: "because",
}));

/** Flip one character in the middle of the ciphertext (always changes the bytes). */
function tamper(token: string): string {
  const parts = token.split(".");
  const c = parts[2];
  const mid = Math.floor(c.length / 2);
  parts[2] = c.slice(0, mid) + (c[mid] === "A" ? "B" : "A") + c.slice(mid + 1);
  return parts.join(".");
}

describe("answer key token", () => {
  test("round-trips, expires, and hides the answers", () => {
    const t = sealAnswerKey("5", qs, 1_000_000);
    const ok = openAnswerKey(t, 1_000_000 + 1000);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.payload.grade, "5");
      assert.equal(ok.payload.items.length, 7);
      assert.equal(ok.payload.items[0].a, "C) 2");
    }
    // opaque: the plaintext answer / question never appears in the token
    assert.doesNotMatch(t, /C\) 2|because|What is/);
    const late = openAnswerKey(t, 1_000_000 + (ANSWER_KEY_TTL_SEC + 5) * 1000);
    assert.deepEqual(late, { ok: false, reason: "expired" });
  });

  test("tampered, truncated, foreign and missing tokens are rejected", () => {
    const t = sealAnswerKey("5", qs);
    const parts = t.split(".");
    const flipped = [parts[0], parts[1], Buffer.from("forged").toString("base64url"), parts[3]].join(".");
    assert.equal(openAnswerKey(flipped).ok, false);
    assert.equal(openAnswerKey(t.slice(0, -4)).ok, false);
    assert.equal(openAnswerKey("k1.a.b.c").ok, false);
    assert.equal(openAnswerKey("pwn").ok, false);
    assert.deepEqual(openAnswerKey(undefined), { ok: false, reason: "missing" });
  });

  test("publicQuestion strips answer and explanation", () => {
    const p = publicQuestion(qs[0]) as Record<string, unknown>;
    assert.equal("correct_answer" in p, false);
    assert.equal("explanation" in p, false);
    assert.equal(p.question, "Fixture item number 0: choose the option marked C.");
    assert.equal(p.target_component_id, "lc-0");
  });
});

describe("generate -> grade flow keeps answers server-side", () => {
  let NextRequest: typeof NextRequestT;
  let generate: { POST: (r: NextRequestT) => Promise<Response> };
  let grade: { POST: (r: NextRequestT) => Promise<Response> };
  const realFetch = globalThis.fetch;
  let ipSeq = 100;
  const llm = Array.from({ length: 7 }, (_, i) => ({
    question: `Fixture item number ${i}: choose the option marked C.`,
    type: "multiple_choice",
    options: ["A) 0", "B) 1", "C) 2", "D) 3"],
    correct_answer: "C) 2",
    explanation: "secret reasoning",
  }));

  before(async () => {
    NextRequest = (await import("next/server")).NextRequest;
    generate = await import("../app/api/diagnostic/generate/route");
    grade = await import("../app/api/diagnostic/grade/route");
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: llm }) } }] }),
        { status: 200 },
      )) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  const post = (url: string, body: unknown) =>
    new NextRequest(`http://localhost${url}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        "x-openai-api-key": "sk-test0000000000000000000000",
        "x-real-ip": `203.0.113.${++ipSeq}`,
      },
    });

  async function start() {
    const res = await generate.POST(post("/api/diagnostic/generate", { grade: "5", jurisdiction: "Texas", refresh: true }));
    assert.equal(res.status, 200);
    return (await res.json()) as {
      grade: string;
      questions: Array<Record<string, unknown> & { id: string }>;
      components: Array<{ id: string; description: string }>;
      answerKey: string;
    };
  }

  test("generate response carries no correct_answer / explanation, only an opaque key", async () => {
    const test = await start();
    const text = JSON.stringify(test);
    assert.equal(test.questions.length, 7);
    assert.ok(test.answerKey.startsWith("k1."));
    assert.doesNotMatch(text, /correct_answer|secret reasoning/);
  });

  test("honest answers are graded against the server key", async () => {
    const t = await start();
    const res = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "5",
        questions: t.questions,
        components: t.components,
        answerKey: t.answerKey,
        answers: t.questions.map((q) => ({ questionId: q.id, answer: "C) 2" })),
      }),
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.percent, 100);
    const wrong = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "5",
        questions: t.questions,
        components: t.components,
        answerKey: t.answerKey,
        answers: t.questions.map((q) => ({ questionId: q.id, answer: "A) 0" })),
      }),
    );
    assert.equal((await wrong.json()).result.percent, 0);
  });

  test("forged client correct_answer is ignored (cannot score 100% with 'pwn')", async () => {
    const t = await start();
    const res = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "5",
        questions: t.questions.map((q) => ({ ...q, correct_answer: "pwn" })),
        components: t.components,
        answerKey: t.answerKey,
        answers: t.questions.map((q) => ({ questionId: q.id, answer: "pwn" })),
      }),
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.percent, 0);
  });

  test("dropping questions cannot raise the score: every keyed item is graded", async () => {
    const t = await start();
    const res = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "5",
        questions: t.questions.slice(0, 1),
        components: t.components,
        answerKey: t.answerKey,
        answers: [{ questionId: "q1", answer: "C) 2" }],
      }),
    );
    const json = await res.json();
    assert.equal(json.result.total, 7);
    assert.equal(json.result.score, 1);
  });

  test("H1: empty / whitespace-only submission -> 400 NO_ANSWERS (not graded as all wrong)", async () => {
    const t = await start();
    for (const answers of [[], t.questions.map((q) => ({ questionId: q.id, answer: "   " }))]) {
      const res = await grade.POST(
        post("/api/diagnostic/grade", {
          grade: "5",
          questions: t.questions,
          components: t.components,
          answerKey: t.answerKey,
          answers,
        }),
      );
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.equal(json.code, "NO_ANSWERS");
      assert.equal(json.result, undefined);
    }
  });

  test("H1: a partial submission is still graded (unanswered = 0 points)", async () => {
    const t = await start();
    const res = await grade.POST(
      post("/api/diagnostic/grade", {
        grade: "5",
        questions: t.questions,
        components: t.components,
        answerKey: t.answerKey,
        answers: [{ questionId: "q1", answer: "C) 2" }],
      }),
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.score, 1);
  });

  test("no key / forged key / different grade -> 400 ANSWER_KEY_INVALID, nothing graded", async () => {
    const t = await start();
    const forgedQs = t.questions.map((q) => ({ ...q, correct_answer: "pwn" }));
    const base = { grade: "5", questions: forgedQs, components: t.components, answers: forgedQs.map((q) => ({ questionId: q.id, answer: "pwn" })) };
    for (const body of [
      base,
      { ...base, answerKey: "k1.AAAA.BBBB.CCCC" },
      { ...base, answerKey: tamper(sealAnswerKey("5", forgedQs as unknown as DiagnosticQuestion[])) },
      { ...base, grade: "6", answerKey: t.answerKey },
    ]) {
      const res = await grade.POST(post("/api/diagnostic/grade", body));
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.equal(json.code, "ANSWER_KEY_INVALID");
      assert.equal(json.result, undefined);
    }
  });
});

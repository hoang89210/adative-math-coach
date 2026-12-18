import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import {
  parseDiagnosticQuestions,
  resolveOptionKey,
} from "./diagnostic-questions";
import { isNonRetryableLlmError } from "./llm-failure";
import {
  resetLlmCacheForTests,
  setLlmCacheStoreForTests,
  type LlmCacheStore,
} from "./llm-cache";

/** C1 (audit Dec 11): diagnostic generate never returns fabricated questions. */

const FORBIDDEN = /Show understanding of|See explanation|Quick check/;

describe("parseDiagnosticQuestions / resolveOptionKey (M3)", () => {
  test("letter keys resolve to the option text; keys outside options are rejected", () => {
    const o = ["A) 1", "B) 2", "C) 3", "D) 4"];
    assert.equal(resolveOptionKey("B", o), "B) 2");
    assert.equal(resolveOptionKey("c)", o), "C) 3");
    assert.equal(resolveOptionKey("b) 2", o), "B) 2");
    assert.equal(resolveOptionKey("zebra", o), null);
    assert.equal(resolveOptionKey("", o), null);
  });

  test("drops invalid items and never invents any", () => {
    const qs = parseDiagnosticQuestions(
      [
        { question: "ok mc", type: "multiple_choice", options: ["a", "b", "c"], correct_answer: "b" },
        { question: "bad key", type: "multiple_choice", options: ["a", "b"], correct_answer: "z" },
        { question: "no options", type: "multiple_choice", correct_answer: "b" },
        { question: "short", type: "short_answer", correct_answer: "42" },
        { question: "", type: "short_answer", correct_answer: "1" },
        { question: "no key", type: "short_answer" },
      ],
      ["lc1", "lc2"],
    );
    assert.deepEqual(qs.map((q) => q.question), ["ok mc", "short"]);
    assert.deepEqual(qs.map((q) => q.id), ["q1", "q2"]);
    assert.equal(parseDiagnosticQuestions(undefined, ["x"]).length, 0);
  });

  test("4xx provider errors are not retried, 5xx / timeouts are", () => {
    assert.equal(isNonRetryableLlmError(new Error("LLM API error 401: bad key")), true);
    assert.equal(isNonRetryableLlmError(new Error("LLM API error 429: quota")), true);
    assert.equal(isNonRetryableLlmError(new Error("LLM API error 503: x")), false);
    assert.equal(isNonRetryableLlmError(new Error("timeout")), false);
  });
});

describe("POST /api/diagnostic/generate never fabricates", () => {
  let NextRequest: typeof NextRequestT;
  let route: { POST: (r: NextRequestT) => Promise<Response> };
  const realFetch = globalThis.fetch;
  let network = 0;
  const rows = new Map<string, unknown>();
  const store: LlmCacheStore = {
    async get(k) {
      return rows.get(k) ?? null;
    },
    async set(k, v) {
      rows.set(k, v);
    },
  };
  const good = Array.from({ length: 7 }, (_, i) => ({
    question: `Fixture item number ${i}: choose the option marked C.`,
    type: "multiple_choice",
    options: ["A) 0", "B) 1", "C) 2", "D) 3"],
    correct_answer: "C) 2",
    explanation: "e",
  }));
  const ok = (questions: unknown[]) =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions }) } }] }),
      { status: 200 },
    );

  before(async () => {
    NextRequest = (await import("next/server")).NextRequest;
    route = await import("../app/api/diagnostic/generate/route");
    setLlmCacheStoreForTests(store);
  });
  after(() => {
    globalThis.fetch = realFetch;
    setLlmCacheStoreForTests(null);
  });
  beforeEach(() => {
    network = 0;
    rows.clear();
    resetLlmCacheForTests();
  });
  const req = (body: unknown, key = "sk-test0000000000000000000000") =>
    new NextRequest("http://localhost/api/diagnostic/generate", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(key ? { "x-openai-api-key": key } : {}) },
    });
  const body = { grade: "6", jurisdiction: "Wyoming" };

  async function assertFailure(res: Response, status: number) {
    assert.equal(res.status, status);
    const text = await res.text();
    const json = JSON.parse(text);
    assert.equal(json.questions, undefined);
    assert.equal(json.code, "LLM_UNAVAILABLE");
    assert.equal(json.retryable, true);
    assert.ok(json.error.length > 20);
    assert.doesNotMatch(text, FORBIDDEN);
    assert.equal(rows.size, 0, "failures are never cached");
  }

  test("provider 401 (bad key) -> 502, no retry, no questions", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      return new Response('{"error":{"message":"Incorrect API key"}}', { status: 401 });
    }) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
    assert.equal(network, 1);
  });

  test("provider 429 (quota) -> 502", async () => {
    globalThis.fetch = (async () => new Response("quota", { status: 429 })) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
  });

  test("network error / timeout -> 502 after one retry", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      throw new DOMException("The operation timed out", "TimeoutError");
    }) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
    assert.equal(network, 2);
  });

  test("fewer than 6 usable questions (twice) -> 502, never padded, never cached", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      return ok(good.slice(0, 5));
    }) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
    assert.equal(network, 2);
  });

  test("invalid JSON / empty content -> 502", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }), { status: 200 })) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
  });

  test("multiple-choice items whose key is not an option are dropped (-> 502 when <6 remain)", async () => {
    const bad = good.map((q, i) => (i < 3 ? { ...q, correct_answer: "nope" } : q));
    globalThis.fetch = (async () => ok(bad)) as typeof fetch;
    await assertFailure(await route.POST(req(body)), 502);
  });

  test("first attempt unusable, retry good -> 200 with real questions", async () => {
    let n = 0;
    globalThis.fetch = (async () => {
      n += 1;
      return ok(n === 1 ? [] : good);
    }) as typeof fetch;
    const res = await route.POST(req(body));
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.questions.length, 7);
    assert.doesNotMatch(JSON.stringify(json), FORBIDDEN);
    assert.equal(n, 2);
  });

  test("success is cached; the cached copy is the validated one", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      return ok(good);
    }) as typeof fetch;
    assert.equal((await route.POST(req(body))).status, 200);
    assert.equal((await route.POST(req(body))).status, 200);
    assert.equal(network, 1);
  });

  test("no key at all -> 401 key required, never questions", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      return ok(good);
    }) as typeof fetch;
    const res = await route.POST(req(body, ""));
    assert.ok(res.status === 401 || res.status === 503);
    assert.equal((await res.json()).questions, undefined);
    assert.equal(network, 0);
  });
});

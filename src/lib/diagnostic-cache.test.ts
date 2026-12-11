import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import {
  diagnosticSeed,
  pickComponentsForDiagnostic,
  selectLearningComponentsByGrade,
} from "./data/learning-components";
import {
  getLlmCacheStats,
  resetLlmCacheForTests,
  setLlmCacheStoreForTests,
  type LlmCacheStore,
} from "./llm-cache";

/** BUG-2 (QA): the diagnostic prompt used Math.random, so the shared cache never hit. */

describe("diagnostic component selection", () => {
  test("seeded selection is deterministic; seed changes the selection", async () => {
    const pack = await selectLearningComponentsByGrade("5", "Texas");
    const all = pack.components;
    const ids = (seed: string) =>
      pickComponentsForDiagnostic(all, 7, "Texas", seed).map((c) => c.id);
    assert.deepEqual(ids("a"), ids("a"));
    assert.equal(ids("a").length, 7);
    assert.notDeepEqual(ids("a"), ids("b"));
    // unseeded keeps the legacy random shuffle (returns count items)
    assert.equal(pickComponentsForDiagnostic(all, 7, "Texas").length, 7);
  });

  test("seed is stable within an ISO week and rotates weekly", () => {
    const mon = diagnosticSeed("5", "Texas", new Date(Date.UTC(2026, 11, 7, 1)));
    const sun = diagnosticSeed("5", "Texas", new Date(Date.UTC(2026, 11, 13, 23)));
    const next = diagnosticSeed("5", "Texas", new Date(Date.UTC(2026, 11, 14, 1)));
    assert.equal(mon, sun);
    assert.notEqual(mon, next);
    assert.notEqual(mon, diagnosticSeed("6", "Texas", new Date(Date.UTC(2026, 11, 7))));
    assert.notEqual(mon, diagnosticSeed("5", "Ohio", new Date(Date.UTC(2026, 11, 7))));
  });
});

describe("POST /api/diagnostic/generate hits the shared cache", () => {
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
    globalThis.fetch = (async () => {
      network += 1;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
                  questions: Array.from({ length: 7 }, (_, i) => ({
                    question: `Q${i}?`,
                    type: "short_answer",
                    correct_answer: "x",
                    explanation: "e",
                  })),
                }), } }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    network = 0;
    rows.clear();
    resetLlmCacheForTests();
  });

  const req = (body: unknown) =>
    new NextRequest("http://localhost/api/diagnostic/generate", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        "x-openai-api-key": "sk-test0000000000000000000000",
      },
    });

  test("identical requests -> one model call, then cache hits", async () => {
    const body = { grade: "5", jurisdiction: "Texas" };
    assert.equal((await route.POST(req(body))).status, 200);
    assert.equal((await route.POST(req(body))).status, 200);
    assert.equal((await route.POST(req(body))).status, 200);
    assert.equal(network, 1);
    assert.equal(getLlmCacheStats().hits, 2);
  });

  test("another grade is a different prompt (miss)", async () => {
    await route.POST(req({ grade: "5", jurisdiction: "Texas" }));
    await route.POST(req({ grade: "6", jurisdiction: "Texas" }));
    assert.equal(network, 2);
  });

  test("an unusable model answer is never cached", async () => {
    globalThis.fetch = (async () => {
      network += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"questions":[]}' } }] }),
        { status: 200 },
      );
    }) as typeof fetch;
    const body = { grade: "5", jurisdiction: "Texas" };
    // C1: unusable output is now a 502 (never placeholder questions); each
    // request tries twice, and nothing is stored.
    assert.equal((await route.POST(req(body))).status, 502);
    assert.equal((await route.POST(req(body))).status, 502);
    assert.equal(network, 4);
    assert.equal(rows.size, 0);
  });

  test("refresh bypasses the cache read", async () => {
    const body = { grade: "5", jurisdiction: "Texas" };
    await route.POST(req(body));
    await route.POST(req({ ...body, refresh: true }));
    assert.equal(network, 2);
  });
});

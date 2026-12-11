import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  LLM_CACHE_ERROR_BACKOFF_MS,
  LLM_CACHE_TTL_MS,
  computeLlmCacheKey,
  getCachedOrCall,
  getLlmCacheStats,
  resetLlmCacheForTests,
  setLlmCacheStoreForTests,
  type LlmCacheStore,
} from "./llm-cache";

const parts = {
  model: "gpt-4o-mini",
  system: "You write a quiz.",
  user: '{"grade":"4"}',
  temperature: 0.4,
};

type Row = { value: unknown; expiresAt: Date };

function memoryStore() {
  const rows = new Map<string, Row>();
  const calls = { get: 0, set: 0 };
  const store: LlmCacheStore = {
    async get(key, now) {
      calls.get += 1;
      const r = rows.get(key);
      return r && r.expiresAt.getTime() > now.getTime() ? r.value : null;
    },
    async set(key, value, expiresAt) {
      calls.set += 1;
      rows.set(key, { value, expiresAt });
    },
  };
  return { store, rows, calls };
}

function clock(startMs = Date.UTC(2026, 11, 4)) {
  let t = startMs;
  return {
    now: () => new Date(t),
    advance: (ms: number) => {
      t += ms;
    },
  };
}

beforeEach(() => resetLlmCacheForTests());
afterEach(() => setLlmCacheStoreForTests(null));

describe("computeLlmCacheKey", () => {
  test("is a deterministic sha256 hex", () => {
    const a = computeLlmCacheKey(parts);
    assert.equal(a, computeLlmCacheKey({ ...parts }));
    assert.match(a, /^[0-9a-f]{64}$/);
  });

  test("changes with model, system, user and temperature", () => {
    const base = computeLlmCacheKey(parts);
    const keys = new Set([
      base,
      computeLlmCacheKey({ ...parts, model: "gpt-4o" }),
      computeLlmCacheKey({ ...parts, system: parts.system + " " }),
      computeLlmCacheKey({ ...parts, user: '{"grade":"5"}' }),
      computeLlmCacheKey({ ...parts, temperature: 0.5 }),
    ]);
    assert.equal(keys.size, 5);
  });

  test("system/user boundary cannot collide", () => {
    assert.notEqual(
      computeLlmCacheKey({ ...parts, system: "ab", user: "c" }),
      computeLlmCacheKey({ ...parts, system: "a", user: "bc" }),
    );
  });

  test("does not depend on, or contain, any API key", () => {
    const key = computeLlmCacheKey(parts);
    assert.equal(key.includes("sk-"), false);
    // the function only accepts prompt parts: no apiKey field exists
    assert.deepEqual(Object.keys(parts).sort(), [
      "model",
      "system",
      "temperature",
      "user",
    ]);
  });
});

describe("getCachedOrCall", () => {
  test("miss calls the model once and stores with a 14-day expiry", async () => {
    const { store, rows } = memoryStore();
    const c = clock();
    let n = 0;
    const out = await getCachedOrCall(
      parts,
      async () => {
        n += 1;
        return { questions: [1, 2, 3] };
      },
      { store, now: c.now, enabled: true },
    );
    assert.deepEqual(out, { questions: [1, 2, 3] });
    assert.equal(n, 1);
    const row = rows.get(computeLlmCacheKey(parts));
    assert.ok(row);
    assert.equal(row.expiresAt.getTime() - c.now().getTime(), LLM_CACHE_TTL_MS);
    assert.equal(LLM_CACHE_TTL_MS, 14 * 24 * 3600 * 1000);
    assert.deepEqual(
      { hits: getLlmCacheStats().hits, misses: getLlmCacheStats().misses },
      { hits: 0, misses: 1 },
    );
  });

  test("hit skips the model call", async () => {
    const { store } = memoryStore();
    const c = clock();
    const opts = { store, now: c.now, enabled: true };
    await getCachedOrCall(parts, async () => ({ v: "first" }), opts);
    let n = 0;
    const out = await getCachedOrCall(
      parts,
      async () => {
        n += 1;
        return { v: "second" };
      },
      opts,
    );
    assert.deepEqual(out, { v: "first" });
    assert.equal(n, 0);
    assert.equal(getLlmCacheStats().hits, 1);
    assert.ok(getLlmCacheStats().lastHitAt);
  });

  test("different prompt is a miss", async () => {
    const { store } = memoryStore();
    const opts = { store, now: clock().now, enabled: true };
    await getCachedOrCall(parts, async () => ({ v: 1 }), opts);
    let n = 0;
    await getCachedOrCall(
      { ...parts, user: "other" },
      async () => {
        n += 1;
        return { v: 2 };
      },
      opts,
    );
    assert.equal(n, 1);
  });

  test("expired entry is a miss and gets refreshed", async () => {
    const { store, rows } = memoryStore();
    const c = clock();
    const opts = { store, now: c.now, enabled: true };
    await getCachedOrCall(parts, async () => ({ v: "old" }), opts);

    c.advance(LLM_CACHE_TTL_MS - 1);
    let n = 0;
    const still = await getCachedOrCall(
      parts,
      async () => {
        n += 1;
        return { v: "new" };
      },
      opts,
    );
    assert.deepEqual(still, { v: "old" });
    assert.equal(n, 0);

    c.advance(1); // exactly at expiry -> expired
    const fresh = await getCachedOrCall(
      parts,
      async () => {
        n += 1;
        return { v: "new" };
      },
      opts,
    );
    assert.deepEqual(fresh, { v: "new" });
    assert.equal(n, 1);
    assert.equal(
      rows.get(computeLlmCacheKey(parts))?.expiresAt.getTime(),
      c.now().getTime() + LLM_CACHE_TTL_MS,
    );
  });

  test("refresh skips the read but overwrites the stored answer", async () => {
    const { store, calls } = memoryStore();
    const opts = { store, now: clock().now, enabled: true };
    await getCachedOrCall(parts, async () => ({ v: 1 }), opts);
    const getsBefore = calls.get;
    const out = await getCachedOrCall(parts, async () => ({ v: 2 }), {
      ...opts,
      refresh: true,
    });
    assert.deepEqual(out, { v: 2 });
    assert.equal(calls.get, getsBefore);
    const again = await getCachedOrCall(parts, async () => ({ v: 3 }), opts);
    assert.deepEqual(again, { v: 2 });
  });

  test("a store read error does not break generation", async () => {
    const store: LlmCacheStore = {
      async get() {
        throw new Error('relation "amc_llm_cache" does not exist');
      },
      async set() {
        throw new Error("should not be reached");
      },
    };
    const out = await getCachedOrCall(parts, async () => ({ ok: true }), {
      store,
      now: clock().now,
      enabled: true,
    });
    assert.deepEqual(out, { ok: true });
    assert.equal(getLlmCacheStats().errors, 1);
  });

  test("a store write error does not break generation", async () => {
    const store: LlmCacheStore = {
      async get() {
        return null;
      },
      async set() {
        throw new Error("permission denied for table amc_llm_cache");
      },
    };
    const out = await getCachedOrCall(parts, async () => ({ ok: true }), {
      store,
      now: clock().now,
      enabled: true,
    });
    assert.deepEqual(out, { ok: true });
    assert.equal(getLlmCacheStats().errors, 1);
  });

  test("after a store error the cache is skipped for 60s, then retried", async () => {
    let gets = 0;
    const store: LlmCacheStore = {
      async get() {
        gets += 1;
        throw new Error("boom");
      },
      async set() {},
    };
    const c = clock();
    const opts = { store, now: c.now, enabled: true };
    await getCachedOrCall(parts, async () => ({ a: 1 }), opts);
    await getCachedOrCall(parts, async () => ({ a: 1 }), opts);
    assert.equal(gets, 1);
    c.advance(LLM_CACHE_ERROR_BACKOFF_MS);
    await getCachedOrCall(parts, async () => ({ a: 1 }), opts);
    assert.equal(gets, 2);
  });

  test("model errors propagate and are never cached", async () => {
    const { store, rows } = memoryStore();
    const opts = { store, now: clock().now, enabled: true };
    await assert.rejects(
      getCachedOrCall(
        parts,
        async () => {
          throw new Error("LLM API error 500");
        },
        opts,
      ),
      /LLM API error 500/,
    );
    assert.equal(rows.size, 0);
  });

  test("non-object responses are not stored; non-object hits are ignored", async () => {
    const { store, rows } = memoryStore();
    const opts = { store, now: clock().now, enabled: true };
    await getCachedOrCall(parts, async () => "text" as unknown, opts);
    assert.equal(rows.size, 0);
    rows.set(computeLlmCacheKey(parts), {
      value: "garbage",
      expiresAt: new Date(Date.UTC(2100, 0, 1)),
    });
    let n = 0;
    await getCachedOrCall(
      parts,
      async () => {
        n += 1;
        return { v: 1 };
      },
      opts,
    );
    assert.equal(n, 1);
  });

  test("disabled cache never touches the store", async () => {
    const { store, calls } = memoryStore();
    const out = await getCachedOrCall(parts, async () => ({ v: 1 }), {
      store,
      enabled: false,
    });
    assert.deepEqual(out, { v: 1 });
    assert.deepEqual(calls, { get: 0, set: 0 });
  });
});

describe("callLlmJson integration (stubbed OpenAI, in-memory store)", () => {
  test("second identical call with cache:true does not hit the network", async () => {
    process.env.POSTGRES_URL = "postgres://x:y@127.0.0.1:1/none";
    delete process.env.LLM_CACHE;
    const { store } = memoryStore();
    setLlmCacheStoreForTests(store);
    const { callLlmJson } = await import("./llm");

    const realFetch = globalThis.fetch;
    let network = 0;
    const seenAuth: string[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      network += 1;
      seenAuth.push(String((init?.headers as Record<string, string>)?.Authorization));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"questions":["q"]}' } }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    try {
      const args = {
        system: "sys",
        user: "usr",
        apiKey: "sk-test0000000000000000000000",
        cache: true,
      };
      const a = await callLlmJson<{ questions: string[] }>(args);
      const b = await callLlmJson<{ questions: string[] }>(args);
      assert.deepEqual(a, { questions: ["q"] });
      assert.deepEqual(b, a);
      assert.equal(network, 1);
      // a different USER's key gets the same cached answer (key is not part of the cache key)
      const c = await callLlmJson<{ questions: string[] }>({
        ...args,
        apiKey: "sk-other000000000000000000000",
      });
      assert.deepEqual(c, a);
      assert.equal(network, 1);
      // without cache:true the model is called every time
      await callLlmJson({ ...args, cache: false });
      assert.equal(network, 2);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("migration 006", () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/008_amc_llm_cache_grants.sql"),
    "utf8",
  );
  const code = sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .toLowerCase();

  test("creates amc_llm_cache with the planned columns", () => {
    assert.match(code, /create table if not exists amc_llm_cache/);
    assert.match(code, /cache_key text primary key/);
    assert.match(code, /response jsonb not null/);
    assert.match(code, /created_at timestamptz/);
    assert.match(code, /expires_at timestamptz[^,]*interval '14 days'/);
  });

  test("grants amc_app following 003's guarded pattern", () => {
    assert.match(code, /rolname = 'amc_app'/);
    assert.match(code, /grant select, insert, update on table amc_llm_cache to amc_app/);
  });

  test("only create/grant: no drop / delete / truncate / alter / other schemas", () => {
    assert.doesNotMatch(code, /\b(drop|delete|truncate|alter)\b/);
    assert.doesNotMatch(code, /\b(drill|monitor)\b/);
    assert.doesNotMatch(code, /create schema/);
  });
});

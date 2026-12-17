import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, describe, test } from "node:test";

/**
 * Bug 8 regression (Blob mode, no DB): looking a learner up by code used to
 * list and download EVERY learner file on each call. Now a code -> id index
 * (path keyed by an HMAC of the code, not guessable from the code) is read:
 * one index read + one profile read. Learners saved before the index are
 * found by one full scan per instance, which backfills the index.
 * The Blob SDK is replaced by an in-memory fake (no network).
 */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING"]) {
  delete process.env[v];
}
process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_fake_test_token";

let learners: typeof import("./learners");
const files = new Map<string, string>();
const calls = { get: 0, list: 0, put: 0 };

const fakeBlob = {
  async put(pathname: string, body: string) {
    calls.put++;
    files.set(pathname, body);
    return { url: `https://fake.blob/${pathname}`, pathname };
  },
  async get(pathname: string) {
    calls.get++;
    const body = files.get(pathname);
    if (body === undefined) return null;
    return { statusCode: 200, stream: new Response(body).body };
  },
  async list(opts: { prefix?: string }) {
    calls.list++;
    const blobs = [...files.keys()]
      .filter((p) => p.startsWith(opts.prefix ?? ""))
      .map((pathname) => ({ pathname, url: `https://fake.blob/${pathname}` }));
    return { blobs, hasMore: false };
  },
};

before(async () => {
  learners = await import("./learners");
  learners.setLearnerBlobApiForTests(fakeBlob as never);
});

beforeEach(() => {
  files.clear();
  learners.resetLearnersMemoryForTests();
});

const resetCalls = () => {
  calls.get = 0;
  calls.list = 0;
  calls.put = 0;
};

describe("findLearnerByCode in Blob mode", () => {
  test("reads the code index + one profile, never lists all learners", async () => {
    const made = [];
    for (let i = 0; i < 6; i++) made.push((await learners.createLearner({ pin: "1234", grade: "4" })).profile);
    learners.resetLearnersMemoryForTests(); // a fresh serverless instance
    resetCalls();

    const target = made[3];
    const found = await learners.findLearnerByCode(target.publicCode.toLowerCase());
    assert.equal(found?.id, target.id);
    assert.equal(calls.list, 0, "listed every learner file");
    assert.ok(calls.get <= 2, `read ${calls.get} files for one lookup`);

    // the index path is not guessable from the code
    for (const p of files.keys()) assert.ok(!p.toUpperCase().includes(target.publicCode), p);
  });

  test("an unknown code does not scan all learners on every miss", async () => {
    for (let i = 0; i < 3; i++) await learners.createLearner({ pin: "1234" });
    learners.resetLearnersMemoryForTests();
    await learners.findLearnerByCode("MATH-000000"); // first miss may scan once (backfill)
    resetCalls();
    for (let i = 1; i <= 5; i++) assert.equal(await learners.findLearnerByCode(`MATH-00000${i}`), null);
    assert.equal(calls.list, 0, "each miss listed every learner file");
    assert.ok(calls.get <= 5, `misses read ${calls.get} files`);
  });

  test("bug 9: a public code collision gets a new code, never overwrites the other learner", async () => {
    const first = (await learners.createLearner({ pin: "1234" })).profile;
    const codes = [first.publicCode, "MATH-B9B9B9"];
    learners.setPublicCodeGeneratorForTests(() => codes.shift() ?? "MATH-E0E0E0");
    try {
      const second = (await learners.createLearner({ pin: "5678" })).profile;
      assert.equal(second.publicCode, "MATH-B9B9B9");
    } finally {
      learners.setPublicCodeGeneratorForTests(null);
    }
    learners.resetLearnersMemoryForTests();
    assert.equal((await learners.verifyLearnerPin(first.publicCode, "1234"))?.id, first.id, "first learner's code now points elsewhere");
  });

  test("a learner saved before the index exists is found and the index backfilled", async () => {
    const id = randomUUID();
    const legacy = {
      id,
      publicCode: "MATH-ABC123",
      pinHash: "00",
      pinSalt: "00",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sessionIds: [],
      componentMastery: {},
      coverageHistory: [],
    };
    files.set(`learners/${id}.json`, JSON.stringify(legacy));
    const found = await learners.findLearnerByCode("math-abc123");
    assert.equal(found?.id, id);

    learners.resetLearnersMemoryForTests();
    resetCalls();
    assert.equal((await learners.findLearnerByCode("MATH-ABC123"))?.id, id);
    assert.equal(calls.list, 0, "index was not backfilled");
  });
});

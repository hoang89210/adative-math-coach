import assert from "node:assert/strict";
import { test } from "node:test";
import { deployCommit } from "../app/api/health/route";

test("health exposes the short deploy commit, or null", () => {
  const saved = process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    assert.equal(deployCommit(), null);
    process.env.VERCEL_GIT_COMMIT_SHA = "377375057d1c5e479f9a907f0f2bf130ba8ea5f8";
    assert.equal(deployCommit(), "3773750");
    process.env.VERCEL_GIT_COMMIT_SHA = "not-a-sha";
    assert.equal(deployCommit(), null);
  } finally {
    if (saved === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
    else process.env.VERCEL_GIT_COMMIT_SHA = saved;
  }
});

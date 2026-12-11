import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

/** N12: the DB-down, rate-limit and cache policy suites that main lacked must stay in the tree. */
test("N12: release policy test suites are present", () => {
  for (const f of [
    "src/lib/db-down-routes.test.ts",
    "src/lib/pin-rate-limit-core.test.ts",
    "src/lib/llm-cache-policy.test.ts",
    "src/lib/llm-cache.test.ts",
    "src/lib/session-lookup-limit.test.ts",
  ]) {
    assert.ok(existsSync(f), f + " missing");
  }
});

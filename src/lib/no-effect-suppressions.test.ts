import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/** Lint rule react-hooks/set-state-in-effect must be satisfied by design, not by suppression. */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

test("no eslint-disable for set-state-in-effect anywhere in src", () => {
  const bad = walk("src").filter((f) => !f.endsWith(".test.ts") && readFileSync(f, "utf8").includes("disable-next-line react-hooks/set-state-in-effect"));
  assert.deepEqual(bad, []);
});

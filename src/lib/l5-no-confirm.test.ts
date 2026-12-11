import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/** L5: no window.confirm that lets a user continue without a key into a guaranteed 401. */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

test("L5: no confirm( dialog in the app source", () => {
  const bad = walk("src").filter((f) => /\bconfirm\s*\(/.test(readFileSync(f, "utf8")) && !f.includes("prompts"));
  assert.deepEqual(bad, []);
});

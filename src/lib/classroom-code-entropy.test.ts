import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** L6: new class codes carry enough entropy to resist guessing (rate limit alone is not enough). */
test("L6: join codes use 6 random bytes (48 bits), teacher codes 8 (64 bits)", () => {
  const src = readFileSync("src/lib/classroom.ts", "utf8");
  assert.ok(src.includes("CLS-" + String.fromCharCode(36) + "{randomBytes(6)"));
  assert.ok(src.includes("TCH-" + String.fromCharCode(36) + "{randomBytes(8)"));
});

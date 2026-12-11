import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** N10: a shared device must let the next person clear the previous child's pre-filled code. */
test("N10: forgetLearnerCode clears both storage keys", async () => {
  const store = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = {};
  g.localStorage = store();
  g.sessionStorage = store();
  const mod = await import("./learner-code");
  mod.rememberLearnerCode("MATH-ABC123");
  assert.equal(mod.readRememberedLearnerCode(), "MATH-ABC123");
  mod.forgetLearnerCode();
  assert.equal(mod.readRememberedLearnerCode(), "");
});

test("N10: parent page offers the forget button", () => {
  const src = readFileSync("src/app/parent/page.tsx", "utf8");
  assert.match(src, /data-testid="forget-learner-code"/);
  assert.match(src, /forgetLearnerCode\(\)/);
});

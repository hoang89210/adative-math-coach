import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { exitDemo, readDemoFlag, setDemoFlag } from "./demo-flag";

/** B-2: demo -> exit (Start another diagnostic / logo) -> real diagnostic: no demo state survives. */
function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
const g = globalThis as unknown as { sessionStorage: ReturnType<typeof memStore> };
beforeEach(() => {
  g.sessionStorage = memStore();
});

test("exitDemo removes the flag and demo payloads but keeps real payloads and sign-in", () => {
  setDemoFlag();
  g.sessionStorage.setItem("diagnosticTest", JSON.stringify({ demo: true, questions: [] }));
  g.sessionStorage.setItem("resultsPayload", JSON.stringify({ demo: true, sessionId: "demo" }));
  g.sessionStorage.setItem("learnerId", "learner-1");
  const removed = exitDemo();
  assert.deepEqual(removed.sort(), ["diagnosticTest", "resultsPayload"]);
  assert.equal(readDemoFlag(), false);
  assert.equal(g.sessionStorage.getItem("diagnosticTest"), null);
  assert.equal(g.sessionStorage.getItem("resultsPayload"), null);
  assert.equal(g.sessionStorage.getItem("learnerId"), "learner-1");

  g.sessionStorage.setItem("diagnosticTest", JSON.stringify({ questions: [1] }));
  g.sessionStorage.setItem("resultsPayload", JSON.stringify({ sessionId: "real" }));
  assert.deepEqual(exitDemo(), []);
  assert.notEqual(g.sessionStorage.getItem("diagnosticTest"), null);
  assert.notEqual(g.sessionStorage.getItem("resultsPayload"), null);
});

test("both exit paths (home landing without ?demo=1, and Start another diagnostic) call exitDemo", () => {
  const home = readFileSync("src/app/page.tsx", "utf8");
  const at = home.indexOf("shouldLeaveDemo(window.location.search)");
  assert.ok(home.slice(at, at + 200).includes("exitDemo()"));
  const results = readFileSync("src/app/results/page.tsx", "utf8");
  const link = results.indexOf("← Start another diagnostic");
  assert.ok(results.slice(Math.max(0, link - 300), link).includes("exitDemo()"));
});

test("/test starts a new test at Q1 and not submitting; /results drops earlier panel state", () => {
  const t = readFileSync("src/app/test/page.tsx", "utf8");
  const a = t.indexOf("if (seenTestKey !== testKey)");
  assert.ok(a > 0);
  for (const c of ["setIndex(0)", "setSubmitting(false)", "setAnswers({})"]) assert.ok(t.slice(a, a + 260).includes(c), c);
  const r = readFileSync("src/app/results/page.tsx", "utf8");
  assert.ok(r.includes("if (seenResultsKey !== resultsKey)"));
});

test("/progress reads the stored result, so a removed demo result cannot show there", () => {
  const p = readFileSync("src/app/progress/page.tsx", "utf8");
  assert.ok(p.includes('useSessionValue("resultsPayload")'));
});

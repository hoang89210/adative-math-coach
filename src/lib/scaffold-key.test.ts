import assert from "node:assert/strict";
import { test } from "node:test";
import { openScaffoldKeys, sealScaffoldKeys } from "./scaffold-key";
import { withScaffoldSteps } from "./scaffolding";
import type { StudySheet } from "./types/quiz";

const sheet: StudySheet = {
  title: "t",
  skillSummary: "s",
  keyIdea: "k",
  workedExample: { problem: "x + 5 = 11", solution: "x = 6" },
  commonMistakes: [],
  tryOnYourOwnTips: [],
  encouragement: "e",
  steps: [
    { stepId: 1, instruction: "subtract 5 from both sides", hint: "undo the +5", expected: "x = 6", delaySeconds: 45, source: "model" },
    { stepId: 2, instruction: "check by substituting", hint: "plug it in", expected: "6", delaySeconds: 45, source: "model" },
  ],
};

test("M4: sealed sheet carries no scaffold answer keys, token round-trips", () => {
  const out = sealScaffoldKeys(withScaffoldSteps(sheet));
  assert.ok(out.stepKey);
  assert.deepEqual(out.steps?.map((s) => s.expected), ["", ""]);
  const wire = JSON.stringify(out);
  assert.equal(wire.includes("x = 6\"") && wire.includes('"expected":"x = 6"'), false);
  const keys = openScaffoldKeys(out.stepKey);
  assert.equal(keys?.steps.find((s) => s.id === 1)?.e, "x = 6");
  // sealed sheet survives withScaffoldSteps in the browser (keys are blank by design)
  assert.equal(withScaffoldSteps(out).steps?.length, 2);
});

test("M4: tampered or foreign tokens are rejected", () => {
  const out = sealScaffoldKeys(sheet);
  const parts = (out.stepKey as string).split(".");
  const mid = Math.floor(parts[2].length / 2);
  parts[2] = parts[2].slice(0, mid) + (parts[2][mid] === "A" ? "B" : "A") + parts[2].slice(mid + 1);
  assert.equal(openScaffoldKeys(parts.join(".")), null);
  assert.equal(openScaffoldKeys("k1.a.b.c"), null);
  assert.equal(openScaffoldKeys(undefined), null);
});

test("M4: /api/scaffolding/check grades server-side and reveals only when correct", async () => {
  for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING"]) delete process.env[v];
  const { NextRequest } = await import("next/server");
  const route = await import("../app/api/scaffolding/check/route");
  const stepKey = sealScaffoldKeys(sheet).stepKey;
  const post = (b: unknown) =>
    route.POST(new NextRequest("http://localhost/api/scaffolding/check", {
      method: "POST",
      body: JSON.stringify(b),
      headers: { "content-type": "application/json", "x-real-ip": "198.51.100.77" },
    }));
  const wrong = await (await post({ stepKey, stepId: 1, answer: "5" })).json();
  assert.equal(wrong.correct, false);
  assert.equal("expected" in wrong, false);
  const blank = await (await post({ stepKey, stepId: 1, answer: "" })).json();
  assert.equal(blank.correct, false);
  const right = await (await post({ stepKey, stepId: 1, answer: "6" })).json();
  assert.equal(right.correct, true);
  assert.equal((await post({ stepKey: "junk", stepId: 1, answer: "6" })).status, 400);
});

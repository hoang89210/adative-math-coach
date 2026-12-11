import assert from "node:assert/strict";
import { after, test } from "node:test";
import { errorResponse } from "./api-errors";
import { LlmContentError } from "./llm-failure";
import { generateCfuCheck } from "./skills/cfu";
import { generateDifferentiation } from "./skills/differentiate";
import { withLlmRequestKey } from "./llm";

/** H4 (audit Dec 11 / Nga H-2): no template CFU (always-A answer) or differentiation pack. */
delete process.env.OPENAI_API_KEY;
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});
const cfuParams = { componentId: "lc-1", skill: "Add mixed numbers", grade: "4" };
const sheet = {
  title: "t",
  skillSummary: "s",
  keyIdea: "k",
  workedExample: { problem: "1+1", solution: "2" },
  commonMistakes: [],
  tryOnYourOwnTips: [],
  encouragement: "e",
};
const withKey = <T>(fn: () => Promise<T>) =>
  withLlmRequestKey(new Request("http://x", { headers: { "x-openai-api-key": "sk-test0000000000000000000000" } }), fn);
const llm = (content: unknown) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 })) as typeof fetch;

test("CFU: no key / LLM error / unusable output -> LlmContentError", async () => {
  await assert.rejects(() => generateCfuCheck(cfuParams), LlmContentError);
  globalThis.fetch = (async () => new Response("x", { status: 500 })) as typeof fetch;
  await assert.rejects(() => withKey(() => generateCfuCheck({ ...cfuParams, skill: "s1" })), LlmContentError);
  globalThis.fetch = llm({ items: [] });
  await assert.rejects(() => withKey(() => generateCfuCheck({ ...cfuParams, skill: "s2" })), LlmContentError);
});

test("CFU: valid output passes through (no template text)", async () => {
  globalThis.fetch = llm({
    focus: "f",
    rigor: "conceptual",
    items: [
      {
        id: "cfu1",
        stem: "1 1/2 + 1 1/2 = ?",
        type: "multiple_choice",
        options: ["A) 2", "B) 3", "C) 4", "D) 5"],
        correct_answer: "B) 3",
        responseRoutes: [
          { choice: "A) 2", reveals: "r", nextStep: "n" },
          { choice: "B) 3", reveals: "r", nextStep: "n" },
        ],
      },
    ],
  });
  const cfu = await withKey(() => generateCfuCheck({ ...cfuParams, skill: "s3" }));
  assert.equal(cfu.items[0].correct_answer, "B) 3");
  assert.doesNotMatch(JSON.stringify(cfu), /Uses the idea correctly/);
});

test("differentiation: no key / unusable output -> LlmContentError", async () => {
  const p = { componentId: "lc-1", skill: "x", grade: "4", sheet };
  await assert.rejects(() => generateDifferentiation(p), LlmContentError);
  globalThis.fetch = llm({ tiers: [] });
  await assert.rejects(() => withKey(() => generateDifferentiation(p)), LlmContentError);
});

test("errorResponse maps LlmContentError to a retryable 502", async () => {
  const res = errorResponse(new LlmContentError("x"));
  assert.equal(res.status, 502);
  const json = await res.json();
  assert.equal(json.code, "LLM_UNAVAILABLE");
  assert.equal(json.retryable, true);
});

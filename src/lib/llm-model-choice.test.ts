import assert from "node:assert/strict";
import { test } from "node:test";
import { modelForBaseUrl } from "./llm";

test("L2: xAI endpoint uses grok-3 (or XAI_MODEL), OpenAI endpoint uses the configured model", () => {
  const saved = { m: process.env.LLM_MODEL, x: process.env.XAI_MODEL };
  try {
    delete process.env.LLM_MODEL;
    delete process.env.XAI_MODEL;
    assert.equal(modelForBaseUrl("https://api.x.ai/v1"), "grok-3");
    assert.equal(modelForBaseUrl("https://api.openai.com/v1"), "gpt-4o-mini");
    process.env.LLM_MODEL = "gpt-4o";
    assert.equal(modelForBaseUrl("https://api.openai.com/v1"), "gpt-4o");
    assert.equal(modelForBaseUrl("https://api.x.ai/v1"), "grok-3");
    process.env.XAI_MODEL = "grok-4";
    assert.equal(modelForBaseUrl("https://api.x.ai/v1"), "grok-4");
  } finally {
    if (saved.m === undefined) delete process.env.LLM_MODEL; else process.env.LLM_MODEL = saved.m;
    if (saved.x === undefined) delete process.env.XAI_MODEL; else process.env.XAI_MODEL = saved.x;
  }
});

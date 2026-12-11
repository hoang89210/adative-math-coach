/**
 * Writes a real model sample pack for grades 4, 7, and 10.
 * Exits without writing JSON when no API key is available.
 * Never invents model output.
 */
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { callLlmJson } from "../src/lib/llm";
import { buildSystemPrompt } from "../src/lib/prompts";

const grades = ["4", "7", "10"] as const;
const outDir = path.join(process.cwd(), "public", "demo", "llm-samples");

async function main() {
  if (!process.env.OPENAI_API_KEY?.trim()) {
    console.error("OPENAI_API_KEY is not set. No sample files were written.");
    process.exitCode = 1;
    return;
  }
  await mkdir(outDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const model = process.env.LLM_MODEL?.trim() || "gpt-4o-mini";
  const apiKey = process.env.OPENAI_API_KEY.trim();
  for (const grade of grades) {
    const diagnostic = await callLlmJson({
      apiKey,
      system: buildSystemPrompt(grade, "diagnostic", { jurisdiction: "Multi-State" }),
      user: JSON.stringify({
        grade,
        jurisdiction: "Multi-State",
        learning_components: [
          { id: `sample-${grade}-a`, description: "Core skill A for this grade", standards: [] },
          { id: `sample-${grade}-b`, description: "Core skill B for this grade", standards: [] },
        ],
      }),
    });
    const practice = await callLlmJson({
      apiKey,
      system: "Write a 3-question multiple-choice quiz JSON: {questions:[{question,options,correct_answer,explanation}]}. Grade-appropriate. No diagrams.",
      user: JSON.stringify({ grade, skill: "the first weak skill from the diagnostic" }),
    });
    const sheet = await callLlmJson({
      apiKey,
      system: "Write a short study sheet JSON: {title,keyIdea,workedExample:{problem,solution},commonMistakes:[]}. No diagrams.",
      user: JSON.stringify({ grade }),
    });
    const lesson = await callLlmJson({
      apiKey,
      system: "Write a short teacher lesson JSON: {title,learningGoal,launch,exploreKeyTask,discuss,exit}. One skill. No worksheets.",
      user: JSON.stringify({ grade }),
    });
    const file = {
      source: "llm",
      generatedAt,
      model,
      grade,
      review: "unread",
      diagnostic,
      practice,
      sheet,
      lesson,
    };
    await writeFile(
      path.join(outDir, `llm-grade-${grade}.json`),
      JSON.stringify(file, null, 2),
    );
    console.log(`wrote llm-grade-${grade}.json`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

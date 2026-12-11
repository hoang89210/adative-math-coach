import type { TutorSheet } from "@/lib/tutor";

const PARTNER_ID = process.env.DEEPTUTOR_PARTNER_ID?.trim() || "pythagoras-mentor";

export function deepTutorBase() {
  return (process.env.DEEPTUTOR_URL?.trim() || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const SOUL = `You are a mentor for one attached study sheet.
Use only that document. Do not use web search, research, or long-term memory.
Cite one exact short quote from the sheet.
If the sheet does not contain the answer, say so.
Do not solve the practice step for the student.`;

async function ensurePartner(base: string) {
  const existing = await fetch(`${base}/api/partners/${PARTNER_ID}`);
  if (existing.ok) return;
  const created = await fetch(`${base}/api/partners`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      partner_id: PARTNER_ID,
      name: "Pythagoras Mentor",
      description: "Answers only from the attached study sheet.",
      soul: { source: "custom", content: SOUL },
      enabled_tools: [],
      builtin_tools: ["rag"],
      mcp_tools: [],
      start: true,
    }),
  });
  if (!created.ok && created.status !== 409) {
    throw new Error(`DeepTutor partner setup failed (${created.status})`);
  }
}

export async function askDeepTutor(question: string, sheet: TutorSheet) {
  const base = deepTutorBase();
  const health = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
  if (!health?.ok) {
    return { ok: false as const, status: 503, error: "Tutor is not ready yet.", code: "TUTOR_UNAVAILABLE" };
  }
  await ensurePartner(base);
  const markdown = [
    `# ${sheet.title}`,
    sheet.skillSummary || "",
    sheet.keyIdea || "",
    sheet.problem || "",
    sheet.solution || "",
    ...(sheet.mistakes ?? []),
    ...(sheet.tips ?? []),
  ].join("\n\n");
  const chat = await fetch(`${base}/api/partners/${PARTNER_ID}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(55_000),
    body: JSON.stringify({
      content: `${question}\n\nAnswer from the attached study sheet only. Put one exact quote from that sheet in double quotes.`,
      attachments: [
        {
          type: "file",
          filename: "study-sheet.md",
          mime_type: "text/markdown",
          base64: Buffer.from(markdown, "utf8").toString("base64"),
        },
      ],
    }),
  });
  if (!chat.ok) {
    return { ok: false as const, status: 503, error: "Tutor is not ready yet.", code: "TUTOR_UNAVAILABLE" };
  }
  const json = (await chat.json()) as { content?: string };
  return { ok: true as const, answer: String(json.content ?? "") };
}

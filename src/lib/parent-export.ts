export type ParentGap = {
  suggestion: string;
  kind?: string;
  dataSource?: string;
  rootLabel?: string | null;
  prompts?: string[];
};

export function buildParentMarkdown(input: {
  publicCode: string;
  grade?: string | null;
  jurisdiction?: string | null;
  gaps: ParentGap[];
}) {
  const lines = [
    `# Progress for ${input.publicCode}`,
    ``,
    `Parent notes. This is one learner, not a class.`,
    ``,
    `- Grade: ${input.grade || "—"}`,
    `- Jurisdiction: ${input.jurisdiction || "—"}`,
    ``,
    `## What to practice first`,
  ];
  if (!input.gaps.length) {
    lines.push(`No foundation gaps yet. Finish a diagnostic while this learner is signed in.`);
  } else {
    input.gaps.slice(0, 3).forEach((gap, i) => {
      lines.push(`${i + 1}. ${gap.suggestion}`);
      if (gap.rootLabel) lines.push(`   - Foundation: ${gap.rootLabel}`);
      if (gap.dataSource) lines.push(`   - Source: ${gap.dataSource}`);
      for (const prompt of gap.prompts ?? []) {
        lines.push(`   - Check: ${prompt}`);
      }
    });
  }
  lines.push(
    ``,
    `## Practice set`,
    `Use the checks above. Do not skip the foundation skill to start the harder one.`,
  );
  return lines.join("\n");
}

export function studySheetMarkdown(sheet: {
  title: string;
  skillSummary?: string;
  keyIdea?: string;
  workedExample?: { problem?: string; solution?: string };
  commonMistakes?: string[];
  tryOnYourOwnTips?: string[];
  timeLabel?: string;
  glossary?: string;
}) {
  const lines = [
    `# ${sheet.title}`,
    ``,
    sheet.timeLabel || "",
    ``,
    sheet.skillSummary || "",
    ``,
    `## Key idea`,
    sheet.keyIdea || "",
    ``,
    `## Worked example`,
    sheet.workedExample?.problem || "",
    ``,
    sheet.workedExample?.solution || "",
    ``,
    `## Common mistakes`,
    ...(sheet.commonMistakes ?? []).map((m) => `- ${m}`),
    ``,
    `## Try on your own`,
    ...(sheet.tryOnYourOwnTips ?? []).map((m) => `- ${m}`),
    ``,
    sheet.glossary || "",
  ];
  return lines.join("\n");
}

export function downloadMarkdown(filename: string, markdown: string) {
  const blob = new Blob([markdown], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

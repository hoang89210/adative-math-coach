export type SharedGap = {
  label: string;
  count: number;
  componentId: string | null;
  kind: "review" | "diagnose";
};

export type GapInput = {
  kind: "review" | "diagnose";
  suggestion: string;
  rootLabel: string | null;
  componentId: string | null;
};

/** Count one gap per learner, then rank gaps shared by the most students. */
export function tallySharedGaps(perLearner: GapInput[][], limit = 5): SharedGap[] {
  const map = new Map<string, SharedGap>();
  for (const gaps of perLearner) {
    const seen = new Set<string>();
    for (const gap of gaps) {
      const label = gap.rootLabel || gap.suggestion;
      const key = gap.componentId || label;
      if (!label || seen.has(key)) continue;
      seen.add(key);
      const prev = map.get(key);
      if (prev) prev.count += 1;
      else {
        map.set(key, {
          label,
          count: 1,
          componentId: gap.componentId,
          kind: gap.kind,
        });
      }
    }
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

export function buildClassExport(input: {
  name: string;
  gradeBand?: string | null;
  jurisdiction?: string | null;
  studentCount: number;
  gaps: SharedGap[];
  assignments: Array<{ skill: string; note?: string | null }>;
  lesson?: string | null;
}): string {
  const lines = [
    `# ${input.name}`,
    ``,
    `Class focus export`,
    ``,
    `- Grade band: ${input.gradeBand || "—"}`,
    `- Jurisdiction: ${input.jurisdiction || "Multi-State"}`,
    `- Students: ${input.studentCount}`,
    ``,
    `## Shared foundation gaps`,
  ];
  if (!input.gaps.length) {
    lines.push(`No shared gaps yet. Students need a signed-in diagnostic first.`);
  } else {
    for (const gap of input.gaps) {
      lines.push(
        `- ${gap.label} — ${gap.count} student${gap.count === 1 ? "" : "s"} (${gap.kind})`,
      );
    }
  }
  lines.push(``, `## Assigned practice`);
  if (!input.assignments.length) {
    lines.push(`None yet.`);
  } else {
    for (const item of input.assignments) {
      lines.push(`- ${item.skill}${item.note ? ` — ${item.note}` : ""}`);
    }
  }
  if (input.lesson) {
    lines.push(``, `## Class focus lesson`, ``, input.lesson.trim());
  }
  return lines.join("\n");
}

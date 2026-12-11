import { getGradeBand } from "@/lib/grades";

export type StudyTime = { low: number; high: number };

function rates(grade: string) {
  const band = getGradeBand(grade);
  if (band === "6-8") return { example: 4, item: 3 };
  if (band === "9-12") return { example: 5, item: 4 };
  return { example: 3, item: 2 };
}

/** Exact minutes, then a small range. Does not call a model. */
export function estimateStudyMinutes(input: {
  grade: string;
  workedExamples?: number;
  practiceItems?: number;
  foundationGap?: boolean;
}): StudyTime {
  const rate = rates(input.grade);
  const low =
    2 +
    rate.example * (input.workedExamples ?? 1) +
    rate.item * (input.practiceItems ?? 0) +
    (input.foundationGap ? 3 : 0);
  return { low, high: low + 3 };
}

function round5(n: number) {
  return Math.max(5, Math.round(n / 5) * 5);
}

export function formatStudyTime(time: StudyTime, locale: "vi" | "en" = "vi") {
  const start = round5(time.low);
  const end = Math.max(start + 5, round5(time.high));
  if (locale === "en") return `About ${start}–${end} minutes. Slow is fine.`;
  return `Khoảng ${start}–${end} phút. Làm chậm vẫn được.`;
}

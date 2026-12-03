export const GRADES_K12 = [
  "K",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "11",
  "12",
] as const;

export type GradeId = (typeof GRADES_K12)[number];

export const GRADE_BANDS: Array<{
  id: string;
  label: string;
  grades: GradeId[];
}> = [
  { id: "K-2", label: "K–2", grades: ["K", "1", "2"] },
  { id: "3-5", label: "3–5", grades: ["3", "4", "5"] },
  { id: "6-8", label: "6–8", grades: ["6", "7", "8"] },
  { id: "9-12", label: "9–12", grades: ["9", "10", "11", "12"] },
];

export function gradeLabel(g: string) {
  return g === "K" ? "Kindergarten" : `Grade ${g}`;
}

export type GradeBandId = "K-2" | "3-5" | "6-8" | "9-12";

/** Band for a grade id. Unknown grades follow the historical high-school default. */
export function getGradeBand(grade: string): GradeBandId {
  const raw = grade.trim();
  const id = raw.toUpperCase() === "K" ? "K" : raw;
  if (id === "K" || id === "1" || id === "2") return "K-2";
  if (id === "3" || id === "4" || id === "5") return "3-5";
  if (id === "6" || id === "7" || id === "8") return "6-8";
  return "9-12";
}

export function isHighSchoolGrade(grade: string) {
  return getGradeBand(grade) === "9-12" && /^(9|10|11|12)$/.test(grade.trim());
}

export function diagnosticBandHint(grade: string): string {
  switch (getGradeBand(grade)) {
    case "K-2":
      return "early elementary: concrete numbers, counting, simple shapes; short sentences";
    case "3-5":
      return "upper elementary: multi-digit ops, fractions, measurement, basic geometry";
    case "6-8":
      return "middle school: ratios, expressions, equations, functions intro, geometry, stats";
    case "9-12":
      return "high school: algebra, functions, geometry/proof language, advanced number/stats as appropriate — still no diagrams required";
  }
}

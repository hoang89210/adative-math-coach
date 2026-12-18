import type { GradeBandId } from "@/lib/grades";

export type PromptType = "diagnostic" | "roadmap";

export type CoachPersonality = {
  bandId: GradeBandId;
  label: string;
  /** How the coach speaks to the student. US English, not localized. */
  address: "you";
  tone: string;
  vocabularyLevel: string;
  exampleStyle: string;
  motivationStyle: string;
  sentenceStructure: string;
  avoid: string[];
  prefer: string[];
};

export type PromptBuildOptions = {
  jurisdiction?: string;
  /** Number of learning components sent; the diagnostic prompt asks for exactly this many questions. */
  componentCount?: number;
};

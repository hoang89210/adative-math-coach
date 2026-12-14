/** Q1 shared vocabulary for the verified question bank. No route behavior changes. */

export const QBANK_VALIDATOR_VERSION = "qbank-v1";

export const QBANK_KINDS = ["mcq", "short", "scaffold"] as const;
export type QbankKind = (typeof QBANK_KINDS)[number];

export const QBANK_STATUSES = ["candidate", "verified", "retired"] as const;
export type QbankStatus = (typeof QBANK_STATUSES)[number];

export const QBANK_GEN_SOURCES = ["server", "byok", "backfill"] as const;
export type QbankGenSource = (typeof QBANK_GEN_SOURCES)[number];

export const QBANK_ORIGINS = [
  "diagnostic",
  "practice",
  "study_sheet",
  "backfill",
] as const;
export type QbankOrigin = (typeof QBANK_ORIGINS)[number];

export const QBANK_RETIRE_REASONS = [
  "suspect_key",
  "too_hard_or_wrong",
  "no_information",
  "reported",
  "reported_low_correct",
] as const;
export type QbankRetireReason = (typeof QBANK_RETIRE_REASONS)[number];

/** The raw item handed to the deterministic gate (before an id is assigned). */
export type RawQbankItem = {
  kind: QbankKind;
  lcId: string;
  lcIds?: string[];
  grade: string;
  lcGrade?: string | null;
  jurisdiction?: string | null;
  standardCodes?: string[];
  lang?: string;
  question: string;
  options?: string[] | null;
  answer: string;
  explanation: string;
  body?: unknown;
  misconceptionId?: string | null;
  difficultyEst: number;
  genModel?: string | null;
  genPromptVersion?: string | null;
  genSource?: QbankGenSource | null;
  origin?: QbankOrigin | null;
};

/** A raw item that passed every deterministic check. Still `candidate`. */
export type ValidQbankItem = RawQbankItem & {
  id: string;
  contentHash: string;
  options: string[] | null;
  normalizedAnswer: string;
  validation: {
    validator_version: string;
    checks: Record<string, boolean>;
  };
};

export type ValidationResult =
  | { ok: true; value: ValidQbankItem }
  | { ok: false; reasons: string[] };

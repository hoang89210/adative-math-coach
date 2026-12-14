import { createHash } from "node:crypto";
import type { RawQbankItem } from "./qbank-types";

/**
 * Deterministic fingerprinting for the question bank. The hash is stable
 * across whitespace, case and option order; the trigram check catches a
 * near-copy whose only difference is a number (a valid variant, so numbers
 * are masked before comparing).
 */

export const QBANK_BANNED_STRINGS = [
  "see explanation",
  "show understanding of",
  "show you understand",
  "quick check",
  "tbd",
  "lorem",
  "placeholder",
  "[insert",
  "{{",
  "undefined",
  "null",
  "n/a",
  "as an ai",
] as const;

const EMPTY_ANSWER = /answer:\s*(?:;|$)/i;

/** Shared by the gate and the legacy placeholder check so they cannot drift. */
export function hasBannedString(text: string): boolean {
  const lower = text.toLowerCase();
  if (QBANK_BANNED_STRINGS.some((s) => lower.includes(s))) return true;
  return EMPTY_ANSWER.test(text);
}

export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function stripOptionPrefix(value: string): string {
  return value.replace(/^\s*[a-d]\s*[).:]\s*/i, "").trim();
}

function normalizedOptions(options: string[]): string[] {
  return options.map((o) => normalizeText(stripOptionPrefix(o))).sort();
}

export function contentHash(item: Pick<
  RawQbankItem,
  "kind" | "lcId" | "question" | "options" | "answer"
>): string {
  const payload = JSON.stringify([
    item.kind,
    item.lcId,
    normalizeText(item.question),
    normalizedOptions(item.options ?? []),
    normalizeText(stripOptionPrefix(item.answer)),
  ]);
  return createHash("sha256").update(payload).digest("hex");
}

/** Numbers become a marker so "2+2?" and "3+4?" compare as the same shape. */
export function maskNumbers(value: string): string {
  return normalizeText(value).replace(/\d+(?:[.,/]\d+)*/g, "#");
}

function trigrams(value: string): Set<string> {
  const clean = maskNumbers(value).replace(/[^a-z# ]+/g, " ").replace(/\s+/g, " ");
  const out = new Set<string>();
  for (let i = 0; i + 3 <= clean.length; i++) out.add(clean.slice(i, i + 3));
  return out;
}

export function trigramSimilarity(a: string, b: string): number {
  const left = trigrams(a);
  const right = trigrams(b);
  if (!left.size && !right.size) return 1;
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const g of left) if (right.has(g)) shared++;
  return shared / (left.size + right.size - shared);
}

export function isNearDuplicate(a: string, b: string, threshold = 0.9): boolean {
  return trigramSimilarity(a, b) >= threshold;
}

import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { key } from "@/lib/answer-key";
import type { StudySheet } from "@/lib/types/quiz";

/**
 * M4 (scaffold): the per-step answer keys never reach the browser.
 * The study-sheet response carries steps with an EMPTY `expected` plus an opaque
 * AES-256-GCM `stepKey` token (same server key as the diagnostic answer key).
 * POST /api/scaffolding/check grades against the token and reveals the key only
 * in its response once the learner has answered that step.
 */
export const SCAFFOLD_KEY_TTL_SEC = 24 * 60 * 60;

type Payload = {
  v: 1;
  exp: number;
  solution: string;
  steps: { id: number; e: string }[];
  /** Skill this key was sealed for. Absent on tokens sealed before the bind. */
  c?: string;
};

export function sealScaffoldKeys(
  sheet: StudySheet,
  nowMs = Date.now(),
  componentId?: string,
): StudySheet {
  if (!sheet.steps?.length) return sheet;
  const payload: Payload = {
    v: 1,
    exp: Math.floor(nowMs / 1000) + SCAFFOLD_KEY_TTL_SEC,
    solution: sheet.workedExample?.solution ?? "",
    steps: sheet.steps.map((s) => ({ id: s.stepId, e: s.expected })),
    ...(componentId ? { c: componentId } : {}),
  };
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]);
  const stepKey = ["s1", iv.toString("base64url"), ct.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
  return { ...sheet, stepKey, steps: sheet.steps.map((s) => ({ ...s, expected: "" })) };
}

export function openScaffoldKeys(token: unknown, nowMs = Date.now()): Payload | null {
  if (typeof token !== "string" || token.length > 8_000) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "s1") return null;
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    const p = JSON.parse(
      Buffer.concat([d.update(Buffer.from(parts[2], "base64url")), d.final()]).toString("utf8"),
    ) as Payload;
    if (p?.v !== 1 || !Array.isArray(p.steps) || p.exp * 1000 < nowMs) return null;
    return p;
  } catch {
    return null;
  }
}

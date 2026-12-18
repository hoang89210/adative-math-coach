import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";
import { getDatabaseUrl } from "@/lib/db/client";
import type { DiagnosticQuestion } from "@/lib/types/quiz";

/**
 * Server-held diagnostic answer key (audit C3).
 *
 * POST /api/diagnostic/generate returns questions WITHOUT correct_answer and
 * an opaque `answerKey` token instead. The token is AES-256-GCM encrypted
 * (confidential + tamper-proof) with a key derived on the server, so the
 * browser can carry it but can neither read the answers nor forge them.
 * POST /api/diagnostic/grade grades ONLY against the key inside the token;
 * any `correct_answer` / `target_component_id` sent by the client is ignored.
 * Stateless, so it works across serverless instances (no new table).
 *
 * Key: HKDF over AMC_ANSWER_KEY_SECRET, else AMC_LEARNER_TOKEN_SECRET, else
 * the database URL (a server secret); with none, a random per-process key
 * (local dev / no-DB). Never logged.
 */

export const ANSWER_KEY_TTL_SEC = 6 * 60 * 60;
const INFO = "amc-answer-key-v1";

let cached: { source: string; key: Buffer } | null = null;
let processKey: Buffer | null = null;

export function key(): Buffer {
  const secret =
    process.env.AMC_ANSWER_KEY_SECRET?.trim() ||
    process.env.AMC_LEARNER_TOKEN_SECRET?.trim() ||
    getDatabaseUrl() ||
    // bug 12: shared by every instance of a Blob deployment (no per-instance key)
    (process.env.BLOB_READ_WRITE_TOKEN?.trim() ? `blob:${process.env.BLOB_READ_WRITE_TOKEN.trim()}` : "") ||
    "";
  if (!secret) {
    processKey ??= randomBytes(32);
    return processKey;
  }
  if (cached?.source === secret) return cached.key;
  const k = Buffer.from(hkdfSync("sha256", secret, "amc-answer-key", INFO, 32));
  cached = { source: secret, key: k };
  return k;
}

/** Test-only: forget cached keys (simulates another instance's cold start). */
export function resetAnswerKeyForTests() {
  cached = null;
  processKey = null;
}

export type AnswerKeyItem = {
  id: string;
  /** correct answer (option text for multiple choice) */
  a: string;
  /** primary target learning component */
  t: string;
  /** extra learning components */
  ts?: string[];
  /** options, so letter answers can be matched */
  o?: string[];
  /** bank id, server-only. Never copied into the public question. */
  b?: string;
};

export type AnswerKeyPayload = { v: 1; exp: number; grade: string; items: AnswerKeyItem[] };

export function sealAnswerKey(
  grade: string,
  questions: DiagnosticQuestion[],
  nowMs = Date.now(),
  bankIds?: Record<string, string>,
): string {
  const payload: AnswerKeyPayload = {
    v: 1,
    exp: Math.floor(nowMs / 1000) + ANSWER_KEY_TTL_SEC,
    grade,
    items: questions.map((q) => ({
      id: q.id,
      a: q.correct_answer,
      t: q.target_component_id,
      ...(q.target_component_ids?.length ? { ts: q.target_component_ids } : {}),
      ...(q.options?.length ? { o: q.options } : {}),
      ...(bankIds?.[q.id] ? { b: bankIds[q.id] } : {}),
    })),
  };
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]);
  return ["k1", iv.toString("base64url"), ct.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
}

export type AnswerKeyCheck =
  | { ok: true; payload: AnswerKeyPayload }
  | { ok: false; reason: "missing" | "malformed" | "expired" };

export function openAnswerKey(token: unknown, nowMs = Date.now()): AnswerKeyCheck {
  if (typeof token !== "string" || !token) return { ok: false, reason: "missing" };
  if (token.length > 32_000) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "k1") return { ok: false, reason: "malformed" };
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[3], "base64url");
    // GCM would accept a truncated tag; require the full 12-byte IV / 16-byte tag.
    if (iv.length !== 12 || tag.length !== 16) return { ok: false, reason: "malformed" };
    const d = createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    const pt = Buffer.concat([d.update(Buffer.from(parts[2], "base64url")), d.final()]).toString("utf8");
    const p = JSON.parse(pt) as AnswerKeyPayload;
    if (p?.v !== 1 || !Array.isArray(p.items) || p.items.length === 0 || typeof p.exp !== "number") {
      return { ok: false, reason: "malformed" };
    }
    if (p.exp * 1000 < nowMs) return { ok: false, reason: "expired" };
    return { ok: true, payload: p };
  } catch {
    return { ok: false, reason: "malformed" };
  }
}

/** Questions as the browser may see them: no answer, no explanation. */
export function publicQuestion(q: DiagnosticQuestion): Omit<DiagnosticQuestion, "correct_answer" | "explanation"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { correct_answer, explanation, ...rest } = q;
  return rest;
}

/** Rebuild gradable questions from a verified key (question text is not needed to grade). */
export function questionsFromKey(p: AnswerKeyPayload): DiagnosticQuestion[] {
  return p.items.map((it) => ({
    id: it.id,
    question: "",
    type: it.o?.length ? "multiple_choice" : "short_answer",
    options: it.o,
    correct_answer: it.a,
    target_component_id: it.t,
    target_component_ids: it.ts,
    explanation: "",
  }));
}

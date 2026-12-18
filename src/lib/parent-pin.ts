import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Parent PIN so a child signed in with the learner PIN cannot change the goal. */

const PIN_RE = /^\d{4,6}$/;
const PARENT_SETUP_TTL_SEC = 10 * 60;

export function isParentPin(value: unknown): value is string {
  return typeof value === "string" && PIN_RE.test(value.trim());
}

function parentPinPepper(): string | null {
  const explicit = process.env.AMC_PARENT_PIN_PEPPER?.trim();
  if (explicit) return explicit;
  const shared = process.env.AMC_LEARNER_TOKEN_SECRET?.trim();
  return shared || null;
}

/** True only when a real server secret is configured (never a hardcoded fallback). */
export function parentPinConfigured(): boolean {
  return Boolean(parentPinPepper());
}

export function hashParentPin(learnerId: string, pin: string): string {
  const pepper = parentPinPepper();
  if (!pepper) {
    throw new Error("Parent PIN secret is not configured");
  }
  return createHash("sha256")
    .update(`${pepper}|parent-pin|${learnerId.toLowerCase()}|${pin.trim()}`)
    .digest("hex");
}

export function parentPinMatches(learnerId: string, pin: string, hash: string): boolean {
  const pepper = parentPinPepper();
  if (!pepper || !isParentPin(pin)) return false;
  const got = Buffer.from(hashParentPin(learnerId, pin));
  const expected = Buffer.from(hash);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

function setupMac(pepper: string, learnerId: string, exp: number): string {
  return createHmac("sha256", pepper)
    .update(`amc-parent-setup-v1|${learnerId.toLowerCase()}|${exp}`)
    .digest("base64url");
}

/**
 * Short-lived token issued only on a fresh parent-surface login so a plain
 * learnerToken in sessionStorage cannot proactively set a parent PIN first.
 */
export function issueParentSetupToken(learnerId: string, nowMs = Date.now()): string | null {
  const pepper = parentPinPepper();
  if (!pepper) return null;
  const exp = Math.floor(nowMs / 1000) + PARENT_SETUP_TTL_SEC;
  return `ps1.${exp}.${setupMac(pepper, learnerId, exp)}`;
}

export function verifyParentSetupToken(
  learnerId: string,
  token: unknown,
  nowMs = Date.now(),
): boolean {
  const pepper = parentPinPepper();
  if (!pepper || typeof token !== "string" || token.length > 200) return false;
  const m = /^ps1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 < nowMs) return false;
  const expected = Buffer.from(setupMac(pepper, learnerId, exp));
  const got = Buffer.from(m[2]);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

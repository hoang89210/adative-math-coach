import { createHash, timingSafeEqual } from "node:crypto";

/** Parent PIN so a child signed in with the learner PIN cannot change the goal. */

const PIN_RE = /^\d{4,6}$/;

export function isParentPin(value: unknown): value is string {
  return typeof value === "string" && PIN_RE.test(value.trim());
}

export function hashParentPin(learnerId: string, pin: string): string {
  const pepper = process.env.AMC_LEARNER_TOKEN_SECRET?.trim() || "amc-parent-pin";
  return createHash("sha256").update(`${pepper}|${learnerId.toLowerCase()}|${pin.trim()}`).digest("hex");
}

export function parentPinMatches(learnerId: string, pin: string, hash: string): boolean {
  const got = Buffer.from(hashParentPin(learnerId, pin));
  const expected = Buffer.from(hash);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

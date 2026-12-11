import { NextResponse } from "next/server";
import { consumeRequestRateLimit, getClientIp } from "@/lib/pin-rate-limit";

/**
 * H5: sessions can be looked up by an 8-character code (32 bits). The public
 * GET routes that accept one share this per-IP limiter so the code space
 * cannot be enumerated. Full UUID lookups (122 random bits) are not limited.
 */
export const SESSION_LOOKUP_PER_IP = 40;

export function isShortSessionRef(ref: string): boolean {
  return ref.replace(/-/g, "").length < 32;
}

/** A 429 response when this IP has used up its short-code lookups, else null. */
export async function limitShortSessionLookup(
  request: Request,
  ref: string,
): Promise<NextResponse | null> {
  if (!ref || !isShortSessionRef(ref)) return null;
  const limit = await consumeRequestRateLimit([
    { key: `session-lookup:ip:${getClientIp(request)}`, max: SESSION_LOOKUP_PER_IP },
  ]);
  if (!limit.limited) return null;
  return NextResponse.json(
    { error: "Too many lookups. Please wait and try again." },
    { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
  );
}

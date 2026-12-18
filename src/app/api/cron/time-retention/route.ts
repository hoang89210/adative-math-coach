import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runTimeRetention } from "@/lib/time-retention";

function isAuthorized(request: NextRequest): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return { ok: false, status: 503, error: "CRON_SECRET is not configured" };
  }
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(auth);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true };
}

/** TD6: scheduled 13-month population aggregation + retention check. */
export async function GET(request: NextRequest) {
  const check = isAuthorized(request);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  const dryRun = request.nextUrl.searchParams.get("dryRun") === "1";
  const result = await runTimeRetention({ dryRun });
  return NextResponse.json(result);
}

export async function POST(request: NextRequest) {
  return GET(request);
}

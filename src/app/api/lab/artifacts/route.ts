import { NextRequest, NextResponse } from "next/server";
import { limitShortSessionLookup } from "@/lib/session-lookup-limit";
import { errorResponse } from "@/lib/api-errors";
import { listLabArtifacts } from "@/lib/lab/artifacts";

export async function GET(request: NextRequest) {
  try {
    const session =
      request.nextUrl.searchParams.get("sessionId") ||
      request.nextUrl.searchParams.get("code") ||
      "";
    if (!session.trim()) {
      return NextResponse.json(
        { error: "sessionId or code is required" },
        { status: 400 },
      );
    }
    const limited = await limitShortSessionLookup(request, session.trim());
    if (limited) return limited;
    const data = await listLabArtifacts(session);
    return NextResponse.json(data);
  } catch (err) {
    // M5: sanitized errors; only a genuinely unknown session is a 404 (DB down -> 503).
    if (err instanceof Error && err.message === "session not found") {
      return NextResponse.json({ error: "session not found" }, { status: 404 });
    }
    return errorResponse(err);
  }
}

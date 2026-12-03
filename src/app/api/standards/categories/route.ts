import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { resolveJurisdiction } from "@/lib/jurisdictions";
import {
  getDomainsForGrade,
  listJurisdictions,
} from "@/lib/standards/catalog";

export async function GET(request: NextRequest) {
  try {
    const grade = request.nextUrl.searchParams.get("grade") ?? "";
    const rawJurisdiction =
      request.nextUrl.searchParams.get("jurisdiction") ?? undefined;
    if (!grade) {
      return NextResponse.json({ error: "grade is required" }, { status: 400 });
    }
    let jurisdiction = rawJurisdiction || undefined;
    if (jurisdiction && jurisdiction !== "All") {
      const resolved = resolveJurisdiction(jurisdiction, listJurisdictions());
      if (!resolved.ok) {
        return NextResponse.json({ error: resolved.error }, { status: 400 });
      }
      jurisdiction = resolved.value;
    }
    const domains = getDomainsForGrade(grade, jurisdiction || undefined);
    return NextResponse.json({
      grade,
      jurisdiction: jurisdiction || "Multi-State",
      jurisdictions: listJurisdictions(),
      domains,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

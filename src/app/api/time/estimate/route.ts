import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import { verifyLearnerToken } from "@/lib/learner-token";
import { clusterFromCode, estimateRemaining, planMinutesPerDay, ttmEnabled } from "@/lib/ttm";
import { getStandardIndex } from "@/lib/data/learning-components";

/** T2/T4. Off unless TTM=on. Does not write. */
export async function POST(request: NextRequest) {
  if (!ttmEnabled()) {
    return NextResponse.json({ error: "Time estimates are off" }, { status: 404 });
  }
  try {
    const body = (await readJsonBody(request, 8 * 1024)) as {
      learnerId?: string;
      learnerToken?: string;
      grade?: string;
      standardCode?: string;
      daysLeft?: number;
    };
    const learnerId = String(body.learnerId ?? "").trim();
    if (!isValidLearnerId(learnerId) || !verifyLearnerToken(learnerId, body.learnerToken).ok) {
      return NextResponse.json({ error: "Sign in to estimate." }, { status: 401 });
    }
    const loaded = await loadLcMastery(learnerId);
    const code = String(body.standardCode ?? "").trim();
    const cluster = code ? clusterFromCode(code) : null;
    const index = getStandardIndex();
    const lcs = [...index.components.values()]
      .filter((c) => !code || c.relatedStandards.some((s) => (cluster ? (s.code ?? "").startsWith(cluster) : s.code === code)))
      .slice(0, 40)
      .map((c) => ({ id: c.id, posterior: loaded.posteriors.get(c.id) }));
    if (code && lcs.length === 0) {
      return NextResponse.json({ error: "That standard is not in the catalog." }, { status: 400 });
    }
    const estimate = estimateRemaining({
      grade: String(body.grade ?? "8"),
      lcs: lcs.length ? lcs : [{ id: "grade" }],
      seed: `${learnerId}:${code}:${new Date().toISOString().slice(0, 10)}`,
    });
    const daysLeft = Number(body.daysLeft);
    const plan = Number.isFinite(daysLeft) && daysLeft > 0
      ? planMinutesPerDay({ remainingP60: estimate.p50, daysLeft, gradeBand: "6-8" })
      : null;
    return NextResponse.json({ estimate, plan, cluster, lcCount: lcs.length });
  } catch (err) {
    return errorResponse(err);
  }
}

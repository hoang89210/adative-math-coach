import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import { loadLearnerById } from "@/lib/learners";
import { verifyLearnerToken } from "@/lib/learner-token";
import {
  clusterFromCode,
  estimateRemaining,
  gradeBandFor,
  loadLearnerPaceMinutes,
  lookupCcssCluster,
  planMinutesPerDay,
  ttmEnabled,
} from "@/lib/ttm";
import {
  getStandardIndex,
  selectLearningComponentsByGrade,
} from "@/lib/data/learning-components";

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
    const [loaded, learner] = await Promise.all([
      loadLcMastery(learnerId),
      loadLearnerById(learnerId).catch(() => null),
    ]);
    const code = String(body.standardCode ?? "").trim();
    const cluster = code ? clusterFromCode(code) : null;
    const clusterInfo = code ? lookupCcssCluster(code) : null;
    const grade =
      String(body.grade ?? "").trim() ||
      clusterInfo?.grade ||
      learner?.currentGrade ||
      "8";
    const jurisdiction = learner?.jurisdiction || "Multi-State";

    let lcs: Array<{ id: string; posterior: ReturnType<typeof loaded.posteriors.get> }>;
    if (code) {
      const index = getStandardIndex();
      lcs = [...index.components.values()]
        .filter((c) =>
          c.relatedStandards.some((s) =>
            cluster ? (s.code ?? "").toUpperCase().startsWith(cluster) : s.code === code,
          ),
        )
        .map((c) => ({ id: c.id, posterior: loaded.posteriors.get(c.id) }));
      if (lcs.length === 0) {
        return NextResponse.json({ error: "That standard is not in the catalog." }, { status: 400 });
      }
    } else {
      // Full grade computation — no 40-component cap.
      const pack = await selectLearningComponentsByGrade(grade, jurisdiction);
      lcs = pack.components.map((c) => ({ id: c.id, posterior: loaded.posteriors.get(c.id) }));
    }

    const paceMinutes = await loadLearnerPaceMinutes(
      learnerId,
      lcs.map((lc) => lc.id),
    );
    const estimate = estimateRemaining({
      grade,
      lcs: lcs.length ? lcs : [{ id: "grade" }],
      paceMinutes,
      seed: `${learnerId}:${grade}:${code}:${new Date().toISOString().slice(0, 10)}`,
    });
    const daysLeft = Number(body.daysLeft);
    const plan =
      Number.isFinite(daysLeft) && daysLeft > 0
        ? planMinutesPerDay({
            remainingP60: estimate.p50,
            daysLeft,
            gradeBand: gradeBandFor(grade),
          })
        : null;
    return NextResponse.json({
      estimate,
      plan,
      grade,
      cluster,
      clusterKnown: Boolean(clusterInfo),
      lcCount: lcs.length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

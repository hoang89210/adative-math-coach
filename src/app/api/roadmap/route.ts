import { NextRequest, NextResponse } from "next/server";
import { errorResponse, readJsonBody } from "@/lib/api-errors";

export const maxDuration = 60;
import { getComponentsByIds } from "@/lib/data/learning-components";
import {
  orderComponentsByProgression,
  priorityTier,
} from "@/lib/data/progression";
import { getGradeBand } from "@/lib/grades";
import { callLlmJson, hasLlmKey, withLlmRequestKey } from "@/lib/llm";
import { logError } from "@/lib/log-safe";
import {
  buildSystemPrompt,
  foundationDiagnoseCopy,
  foundationReviewCopy,
  getCoachIntro,
  localCheckpoint,
  localDeepenMastery,
  localDeepenMoves,
  localDeepenWhy,
  localEmptySummary,
  localGapSummary,
  localMasteryLine,
  localStudyMoves,
  localWhyNext,
  localWhyStart,
  roadmapUserContext,
} from "@/lib/prompts";

import { loadMastery, updateMasteryRoadmap } from "@/lib/mastery";
import { analyzeRootGaps } from "@/lib/data/prereq-graph";
import { type BetaParams, posteriorsFromTallies } from "@/lib/lc-mastery";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import type { CoachPriority, FoundationStep, Roadmap } from "@/lib/types/quiz";

/**
 * Root-gap foundations: prepend "Ôn nền tảng" (review) or "Kiểm tra nhanh"
 * (diagnose, when earlier skills have no data) steps to the plan. Uses the
 * learner's cumulative LC posteriors when the session has a learner, else
 * this session's evidence. Never throws (plan still works without it).
 */
async function withFoundations(
  roadmap: Roadmap,
  session: { learnerId?: string; jurisdiction?: string; grade?: string; result: { byComponent: Array<{ componentId: string; correct: number; total: number }> } },
): Promise<Roadmap> {
  try {
    let posteriors = new Map<string, BetaParams>();
    if (session.learnerId && isValidLearnerId(session.learnerId)) {
      posteriors = (await loadLcMastery(session.learnerId)).posteriors;
    }
    if (posteriors.size === 0) {
      posteriors = posteriorsFromTallies(session.result.byComponent);
    }
    const reports = analyzeRootGaps({
      posteriors,
      jurisdiction: session.jurisdiction,
      grade: session.grade,
      maxReports: 2,
    });
    if (!reports.length) return { ...roadmap, foundations: [] };
    const foundations: FoundationStep[] = reports.map((r) => ({
      kind: r.kind,
      suggestion: r.suggestion,
      rootStandardId: r.root?.standardId ?? null,
      rootLabel: r.root?.label ?? null,
      checkLabels: r.checkPrereqs.map((c) => c.label),
      targetStandardId: r.target.standardId,
      targetLabel: r.target.label,
      rootLcId: r.root?.lcId ?? r.diagnostics[0]?.lcId ?? null,
      depth: r.depth,
      dataSource: r.dataSource,
      rootState: r.root?.state ?? null,
      diagnostics: r.diagnostics.map((d) => ({
        lcId: d.lcId,
        skill: d.skill,
        prompt: d.prompt,
      })),
    }));
    const existing = roadmap.priorities ?? [];
    const have = new Set(existing.map((p) => p.componentId));
    const source = (f: FoundationStep) =>
      f.dataSource === "heuristic"
        ? " (prerequisite guessed by heuristic: same domain, lower grade)"
        : " (Learning Commons progression)";
    const grade = session.grade ?? "";
    const extra: CoachPriority[] = foundations
      .filter((f) => f.rootLcId && !have.has(f.rootLcId))
      .map((f) => {
        if (f.kind === "review") {
          const copy = foundationReviewCopy(grade, {
            depth: f.depth,
            targetLabel: f.targetLabel,
            rootLabel: f.rootLabel ?? "the earlier skill",
            sourceNote: source(f),
          });
          return {
            order: 0,
            componentId: f.rootLcId!,
            skill: f.suggestion,
            whyNow: copy.whyNow,
            masteryLooksLike: copy.masteryLooksLike,
            studyMoves: copy.studyMoves,
            dependsOn: [],
            priority: "high" as const,
            standardCodes: f.rootLabel ? [f.rootLabel] : [],
          };
        }
        const copy = foundationDiagnoseCopy(grade, {
          targetLabel: f.targetLabel,
          sourceNote: source(f),
        });
        return {
          order: 0,
          componentId: f.rootLcId!,
          skill: f.suggestion,
          whyNow: copy.whyNow,
          masteryLooksLike: copy.masteryLooksLike,
          studyMoves: f.diagnostics.map((d) => d.prompt).slice(0, 3),
          dependsOn: [],
          priority: "high" as const,
          standardCodes: f.checkLabels ?? [],
        };
      });
    const priorities = [...extra, ...existing].map((p, i) => ({
      ...p,
      order: i + 1,
    }));
    return { ...roadmap, foundations, priorities };
  } catch (err) {
    logError("root-gap foundations failed", err);
    return roadmap;
  }
}

type LlmCoachPlan = {
  summary?: string;
  priorities?: Array<{
    componentId?: string;
    skill?: string;
    whyNow?: string;
    masteryLooksLike?: string;
    studyMoves?: string[];
    dependsOn?: string[];
    priority?: string;
  }>;
  strengthsToKeep?: string[];
  nextCheckpoint?: string;
};

function buildLocalCoachPlan(input: {
  grade: string;
  percent: number;
  orderedWeak: Array<{
    componentId: string;
    description: string;
    correct: number;
    total: number;
    standardCodes: string[];
    dependsOnLabels: string[];
  }>;
  strong: Array<{ description: string }>;
}): Roadmap {
  const { orderedWeak, strong, percent, grade } = input;

  if (orderedWeak.length === 0) {
    return {
      summary: localEmptySummary(grade, percent),
      priorities: strong.slice(0, 4).map((s, i) => ({
        order: i + 1,
        componentId: `strong-${i}`,
        skill: s.description,
        whyNow: localDeepenWhy(grade),
        masteryLooksLike: localDeepenMastery(grade, s.description),
        studyMoves: localDeepenMoves(grade),
        dependsOn: [],
        priority: priorityTier(i, Math.max(strong.length, 1)),
        standardCodes: [],
      })),
      strengthsToKeep: strong.slice(0, 5).map((s) => s.description),
      nextCheckpoint: localCheckpoint(grade, true),
    };
  }

  const priorities: CoachPriority[] = orderedWeak
    .slice(0, 6)
    .map((w, i) => ({
      order: i + 1,
      componentId: w.componentId,
      skill: w.description,
      whyNow:
        i === 0
          ? localWhyStart(grade, w.dependsOnLabels.length > 0)
          : localWhyNext(grade, w.description),
      masteryLooksLike: localMasteryLine(grade, w.description),
      studyMoves: localStudyMoves(grade),
      dependsOn: w.dependsOnLabels,
      priority: priorityTier(i, Math.min(orderedWeak.length, 6)),
      standardCodes: w.standardCodes,
    }));

  return {
    summary: localGapSummary(grade, percent, orderedWeak.length),
    priorities,
    strengthsToKeep: strong.slice(0, 5).map((s) => s.description),
    nextCheckpoint: localCheckpoint(grade, false),
  };
}

function withCoachVoice(roadmap: Roadmap, grade: string): Roadmap {
  return {
    ...roadmap,
    coachIntro: roadmap.coachIntro || getCoachIntro(grade),
    gradeBand: roadmap.gradeBand || getGradeBand(grade),
  };
}

export async function POST(request: NextRequest) {
  return withLlmRequestKey(request, async () => {
  try {
    const body = (await readJsonBody(request)) as {
      sessionId?: string;
      refresh?: boolean;
    };
    const sessionId = String(body.sessionId ?? "").trim();
    if (!sessionId) {
      return NextResponse.json(
        { error: "sessionId is required" },
        { status: 400 },
      );
    }

    const session = await loadMastery(sessionId);
    if (!session) {
      return NextResponse.json({ error: "session not found" }, { status: 404 });
    }

    // Serve cached coach plan unless refresh requested
    if (
      session.roadmap?.priorities?.length &&
      !body.refresh &&
      session.roadmap.summary
    ) {
      return NextResponse.json({
        sessionId,
        roadmap: withCoachVoice(session.roadmap, session.result.grade),
      });
    }

    const { result } = session;
    const weakIds = result.weakComponents.map((c) => c.componentId);
    const meta = await getComponentsByIds(result.grade, weakIds);
    const metaById = new Map(meta.map((m) => [m.id, m]));

    const weakForOrder = result.weakComponents.map((w) => {
      const m = metaById.get(w.componentId);
      return {
        componentId: w.componentId,
        description: w.description,
        correct: w.correct,
        total: w.total,
        standardIds: (m?.relatedStandards ?? []).map((s) => s.id),
        standardCodes: (m?.relatedStandards ?? [])
          .map((s) => s.code)
          .filter(Boolean) as string[],
      };
    });

    const ordered = orderComponentsByProgression(weakForOrder);

    // Map dependsOn standard ids -> human labels when possible
    const stdLabel = new Map<string, string>();
    for (const m of meta) {
      for (const s of m.relatedStandards) {
        stdLabel.set(s.id, s.code || s.description.slice(0, 80));
      }
    }

    const orderedWeak = ordered.map((o) => ({
      componentId: o.componentId,
      description: o.description,
      correct: o.correct,
      total: o.total,
      standardCodes:
        weakForOrder.find((w) => w.componentId === o.componentId)
          ?.standardCodes ?? [],
      dependsOnLabels: o.dependsOnStandardIds
        .map((id) => stdLabel.get(id) || id)
        .slice(0, 3),
    }));

    let roadmap = buildLocalCoachPlan({
      grade: result.grade,
      percent: result.percent,
      orderedWeak,
      strong: result.strongComponents,
    });

    if (hasLlmKey()) {
      try {
        const llm = await callLlmJson<LlmCoachPlan>({
          system: buildSystemPrompt(result.grade, "roadmap"),
          user: JSON.stringify({
            grade: result.grade,
            ...roadmapUserContext(result.grade),
            percent: result.percent,
            orderedGaps: orderedWeak.map((w, i) => ({
              order: i + 1,
              componentId: w.componentId,
              skill: w.description,
              correct: w.correct,
              total: w.total,
              standardCodes: w.standardCodes,
              dependsOn: w.dependsOnLabels,
              suggestedPriority: priorityTier(
                i,
                Math.min(orderedWeak.length, 6),
              ),
            })),
            strengths: result.strongComponents.map((s) => s.description),
          }),
        });

        const byId = new Map(
          orderedWeak.map((w) => [w.componentId, w] as const),
        );
        const priorities: CoachPriority[] = (llm.priorities ?? [])
          .map((p, i) => {
            const id = String(p.componentId ?? "");
            const base = byId.get(id);
            if (!base && orderedWeak.length > 0) {
              // allow extension-only ids when no weak skills
            }
            const tier =
              p.priority === "medium" || p.priority === "later"
                ? p.priority
                : p.priority === "high"
                  ? "high"
                  : priorityTier(i, 6);
            return {
              order: i + 1,
              componentId: id || base?.componentId || `item-${i}`,
              skill: String(p.skill ?? base?.description ?? "Skill"),
              whyNow: String(p.whyNow ?? ""),
              masteryLooksLike: String(p.masteryLooksLike ?? ""),
              studyMoves: (p.studyMoves ?? [])
                .map(String)
                .filter(Boolean)
                .slice(0, 4),
              dependsOn: (p.dependsOn ?? base?.dependsOnLabels ?? []).map(
                String,
              ),
              priority: tier,
              standardCodes: base?.standardCodes ?? [],
            } satisfies CoachPriority;
          })
          .filter((p) => p.skill && p.whyNow && p.studyMoves.length > 0);

        if (priorities.length >= 1) {
          roadmap = {
            summary: String(llm.summary ?? roadmap.summary),
            priorities: priorities.slice(0, 6),
            strengthsToKeep: (llm.strengthsToKeep ?? roadmap.strengthsToKeep)
              ?.map(String)
              .slice(0, 6),
            nextCheckpoint: String(
              llm.nextCheckpoint ?? roadmap.nextCheckpoint ?? "",
            ),
          };
        }
      } catch (err) {
        logError("LLM coach plan failed, using local", err);
      }
    }

    roadmap = withCoachVoice(
      await withFoundations(roadmap, session),
      result.grade,
    );
    await updateMasteryRoadmap(sessionId, roadmap);
    return NextResponse.json({ sessionId, roadmap });
  } catch (err) {
    return errorResponse(err);
  }
});
}

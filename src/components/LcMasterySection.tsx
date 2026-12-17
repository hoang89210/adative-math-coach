"use client";

import { useEffect, useState } from "react";
import { apiErrorMessage, apiFetch, appFetch } from "@/lib/client-api-key";
import type { RootGapReport } from "@/lib/data/prereq-graph";
import { getGradeBand, type GradeBandId } from "@/lib/grades";
import type { HeatmapRow, MasteryState, MasterySummary } from "@/lib/lc-mastery";
import type { PublicPracticeQuestion as PracticeQuestion } from "@/lib/types/quiz";

/**
 * LC mastery heatmap (standard -> LC) + root-gap suggestions.
 * Data comes from POST /api/mastery (our own Beta statistics only).
 *
 * No-DB fallback on the client: when `storageKey` is set, the last report
 * that had data is kept in localStorage; if the server later answers from
 * an empty in-memory store (cold start, no Postgres), the snapshot is shown
 * and clearly labelled. No API keys are ever stored here.
 */

export type PracticeQueueItem = {
  lcId: string;
  description: string;
  state: MasteryState;
  mean: number;
  due: boolean;
  dueAt: string | null;
  reason: "gap_due" | "learning_due" | "insufficient_due" | "mastered_review" | "upcoming";
};

type PracticeOutcome = {
  correct: number;
  total: number;
  misconceptions: Array<{ id: string; description: string }>;
  mastery: {
    lcId: string;
    before: { mean: number; state: MasteryState };
    after: { mean: number; state: MasteryState };
    transition: "improved" | "declined" | "unchanged";
  } | null;
  next: { lcId: string; description: string; state: MasteryState; reason: string } | null;
};

const REASON_LABEL: Record<string, string> = {
  gap_due: "Gap — due for review",
  learning_due: "Still learning — due for review",
  insufficient_due: "Needs more evidence",
  mastered_review: "Mastered — quick refresher",
  upcoming: "Coming up soon",
  root_gap: "Foundation skill to fix first",
  keep_going: "Keep going on this one",
};

export type MasteryApiResponse = {
  mode: "learner" | "session";
  store: "db" | "memory" | "session";
  persisted: boolean;
  heatmap: HeatmapRow[];
  rootGaps: RootGapReport[];
  /** spaced-review queue (older cached snapshots may not have it) */
  practiceQueue?: PracticeQueueItem[];
  todayPlan?: {
    restart: boolean;
    emptyNote: string | null;
    items: Array<{ lcId: string; kind: string; reason: string; estMinutes: number; needsRefresh: boolean; description: string }>;
  } | null;
  goal?: {
    targetCode: string;
    targetLabel: string;
    deadline: string;
    plan: { status: string; daysLeft: number } | null;
  } | null;
  lcCount: number;
  thresholds: {
    masteredMinMean: number;
    masteredMinN: number;
    gapMaxMean: number;
    gapMinN: number;
    insufficientBelowN: number;
  };
  prereqData: {
    source: string;
    edgeCount: number;
    alignmentCount: number;
    heuristicFallback: string;
  };
};

type Props = {
  request: { learnerId?: string; learnerToken?: string; sessionId?: string; jurisdiction?: string; refreshToken?: number };
  storageKey?: string;
  showHeatmap?: boolean;
  showRootGaps?: boolean;
  title?: string;
  /** shown when the API aggregated every session of the learner */
  aggregationNote?: string;
  /** Session used to generate and record a practice quiz for a clicked skill. */
  practice?: {
    sessionId?: string;
    learnerId?: string;
    learnerToken?: string;
  };
  /** Skip the API and show this saved report. Used by no-key demo. */
  snapshot?: MasteryApiResponse;
  /** Parent copy is Vietnamese. Learner copy stays English. */
  audience?: "learner" | "parent";
  onToday?: () => void;
  timeLabel?: string;
};

type SelectedCell = {
  lcId: string;
  description: string;
  code: string | null;
  summary: MasterySummary;
};

const STATE_LABEL: Record<MasteryState, string> = {
  mastered: "Mastered",
  gap: "Gap",
  learning: "Learning",
  insufficient: "Not enough data",
};

const STATE_CHIP: Record<MasteryState, string> = {
  mastered: "bg-emerald-50 text-emerald-800 border-emerald-200",
  gap: "bg-red-50 text-red-800 border-red-200",
  learning: "bg-amber-50 text-amber-900 border-amber-200",
  insufficient: "bg-zinc-50 text-zinc-600 border-zinc-200",
};

function fmt(x: number) {
  return Number.isInteger(x) ? String(x) : x.toFixed(2);
}

/** Red (0%) -> amber (50%) -> green (100%). */
export function masteryColor(mean: number) {
  const hue = Math.round(Math.max(0, Math.min(1, mean)) * 120);
  return `hsl(${hue} 70% 45%)`;
}

export function cellTooltip(label: string, s: MasterySummary) {
  return [
    label,
    `Correct: ${fmt(s.correct)} · Wrong: ${fmt(s.wrong)}`,
    `Mastery ${Math.round(s.mean * 100)}% (80% sure ≥ ${Math.round(s.lower80 * 100)}%)`,
    `Beta(${fmt(s.alpha)}, ${fmt(s.beta)}) · n=${fmt(s.n)}`,
    STATE_LABEL[s.state],
  ].join("\n");
}

function readSnapshot(key?: string): MasteryApiResponse | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as MasteryApiResponse) : null;
  } catch {
    return null;
  }
}

export function standardDomain(code: string | null) {
  if (!code) return "Other";
  const parts = code.split(".");
  const token = parts.length >= 2 ? parts[1] : "";
  return /^[A-Za-z]{1,6}$/.test(token) ? token.toUpperCase() : "Other";
}

export function standardGrade(code: string | null): string | null {
  if (!code) return null;
  const head = code.split(".")[0] ?? "";
  if (/^k$/i.test(head)) return "K";
  if (/^\d{1,2}$/.test(head)) return String(Number(head));
  return null;
}

export function LcMasterySection({
  request,
  storageKey,
  showHeatmap = true,
  showRootGaps = true,
  title = "Skill mastery map",
  aggregationNote,
  practice,
  snapshot,
  audience = "learner",
  onToday,
  timeLabel,
}: Props) {
  const [fetched, setData] = useState<MasteryApiResponse | null>(null);
  const [fetchedFromSnapshot, setFromSnapshot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetching, setLoading] = useState(!snapshot);
  const [reload, setReload] = useState(0);
  const [domain, setDomain] = useState("all");
  const [band, setBand] = useState<"all" | GradeBandId>("all");
  const [stateFilter, setStateFilter] = useState<"active" | "all" | MasteryState>("active");
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const [quiz, setQuiz] = useState<PracticeQuestion[] | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [quizNote, setQuizNote] = useState<string | null>(null);
  // AI failure (502/503 retryable): offer Retry; never placeholder items
  const [retryPractice, setRetryPractice] = useState<{ id: string; skill: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<PracticeOutcome | null>(null);
  const reqKey = JSON.stringify(request);
  // A caller-supplied snapshot is derived, not copied into state by an effect.
  const data = snapshot ?? fetched;
  const fromSnapshot = Boolean(snapshot) || fetchedFromSnapshot;
  const loading = snapshot ? false : fetching;

  useEffect(() => {
    if (snapshot) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await appFetch("/api/mastery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: reqKey,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || "Could not load mastery");
        const r = json as MasteryApiResponse;
        if (cancelled) return;
        const snap = readSnapshot(storageKey);
        if (r.lcCount === 0 && r.store !== "db" && snap && snap.lcCount > 0) {
          setData(snap);
          setFromSnapshot(true);
        } else {
          setData(r);
          setFromSnapshot(false);
          if (storageKey && r.lcCount > 0) {
            try {
              localStorage.setItem(storageKey, JSON.stringify(r));
            } catch {
              // storage full / disabled — ignore
            }
          }
        }
      } catch (e) {
        if (cancelled) return;
        const snap = readSnapshot(storageKey);
        if (snap) {
          setData(snap);
          setFromSnapshot(true);
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reqKey, storageKey, reload, snapshot]);

  if (loading) {
    return (
      <section className="rounded-2xl border border-zinc-200 bg-white p-5 text-sm text-zinc-500">
        Loading skill mastery…
      </section>
    );
  }
  if (error) {
    return (
      <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
        {error}
      </section>
    );
  }
  if (!data) return null;

  const domains = [
    ...new Set(data.heatmap.map((row) => standardDomain(row.code))),
  ].sort();
  const filtered = data.heatmap.filter((row) => {
    if (domain !== "all" && standardDomain(row.code) !== domain) return false;
    if (band !== "all") {
      const g = standardGrade(row.code);
      if (!g || getGradeBand(g) !== band) return false;
    }
    if (stateFilter === "active" && row.summary.state !== "gap" && row.summary.state !== "learning") {
      return false;
    }
    if (stateFilter !== "all" && stateFilter !== "active" && row.summary.state !== stateFilter) {
      return false;
    }
    return true;
  });

  async function startPractice(componentId: string, skill: string, refresh = false) {
    if (!practice?.sessionId) return;
    setBusy(true);
    setQuiz(null);
    setQuizNote(null);
    setRetryPractice(null);
    setQuizAnswers({});
    setOutcome(null);
    try {
      const res = await apiFetch("/api/practice/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: practice.sessionId,
          componentId,
          skill,
          mode: "quiz",
          refresh,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json?.retryable) setRetryPractice({ id: componentId, skill });
        throw new Error(apiErrorMessage(json, "Practice failed"));
      }
      setSelected({
        lcId: componentId,
        description: json.description || skill,
        code: selected?.code ?? null,
        summary: selected?.summary ?? {
          mean: 0,
          lower80: 0,
          n: 0,
          correct: 0,
          wrong: 0,
          alpha: 1,
          beta: 1,
          state: "insufficient",
        },
      });
      setQuiz(json.questions ?? []);
    } catch (e) {
      setQuizNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitPractice() {
    if (!practice?.sessionId || !selected || !quiz) return;
    setBusy(true);
    setQuizNote(null);
    try {
      const res = await appFetch("/api/practice/record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: practice.sessionId,
          componentId: selected.lcId,
          learnerId:
            practice.learnerId ??
            (typeof window !== "undefined"
              ? sessionStorage.getItem("learnerId") ?? undefined
              : undefined),
          learnerToken:
            practice.learnerToken ??
            (typeof window !== "undefined"
              ? sessionStorage.getItem("learnerToken") ?? undefined
              : undefined),
          answers: Object.entries(quizAnswers).map(([questionId, answer]) => ({
            questionId,
            answer,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not save practice");
      setQuizNote(
        json.demo
          ? `You got ${json.correct}/${json.total}. Demo Mode — nothing is saved.`
          : json.recorded
          ? `Saved ${json.correct}/${json.total}. The map will refresh.`
          : json.alreadyRecorded
          ? `You got ${json.correct}/${json.total}. Only your first try on this quiz counts on the map — generate a new quiz to practice more.`
          : `You got ${json.correct}/${json.total}. Sign in to save this on your map.`,
      );
      setOutcome({
        correct: json.correct,
        total: json.total,
        misconceptions: json.misconceptions ?? [],
        mastery: json.mastery ?? null,
        next: json.next ?? null,
      });
      if (json.recorded) setReload((n) => n + 1);
    } catch (e) {
      setQuizNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="lc-mastery">
      {showRootGaps && (
        <DashboardPath
          reports={data.rootGaps}
          audience={audience}
          busy={busy}
          canPractice={Boolean(practice?.sessionId)}
          onPractice={(componentId, skill) => void startPractice(componentId, skill)}
          onToday={onToday}
          timeLabel={timeLabel}
        />
      )}
      {data.mode === "learner" && data.todayPlan && (
        <section className="rounded-2xl border border-indigo-100 bg-white p-4" data-testid="today-plan">
          <h3 className="font-semibold text-zinc-900">Hôm nay</h3>
          {data.goal && (
            <p className="mt-1 text-sm text-zinc-600">
              Mục tiêu {data.goal.targetCode} · hạn {data.goal.deadline}
              {data.goal.plan ? ` · ${data.goal.plan.status}` : ""}
            </p>
          )}
          {data.todayPlan.items.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">{data.todayPlan.emptyNote}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {data.todayPlan.items.map((item) => (
                <li key={item.lcId} className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    <span className="font-medium">{item.description}</span>
                    <span className="block text-zinc-500">{item.reason} · {item.estMinutes} phút</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy || !practice?.sessionId}
                    onClick={() => void startPractice(item.lcId, item.description, item.needsRefresh)}
                    className="min-h-11 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Bắt đầu
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {practice?.sessionId && !quiz && (
        <DuePracticePanel
          queue={data.practiceQueue ?? []}
          outcome={outcome}
          busy={busy}
          onPractice={(componentId, skill) => void startPractice(componentId, skill)}
          onDismissOutcome={() => setOutcome(null)}
        />
      )}
      {quizNote && !quiz && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {quizNote}
          {retryPractice && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void startPractice(retryPractice.id, retryPractice.skill)}
              className="ml-3 rounded-lg bg-amber-600 px-3 py-1 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-60"
            >
              Thử lại / Retry
            </button>
          )}
        </p>
      )}
      {quiz && selected && (
        <PracticePanel
          skill={selected.description}
          questions={quiz}
          answers={quizAnswers}
          note={quizNote}
          outcome={outcome}
          busy={busy}
          onPractice={(componentId, skill) => void startPractice(componentId, skill)}
          onAnswer={(id, value) => setQuizAnswers((prev) => ({ ...prev, [id]: value }))}
          onSubmit={() => void submitPractice()}
          onClose={() => setQuiz(null)}
        />
      )}
      {showHeatmap && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{title}</h2>
            <span className="text-[11px] text-zinc-500">
              {data.mode === "learner" ? "All sessions for this learner" : "This session only"} ·{" "}
              {data.store === "db"
                ? "saved"
                : data.store === "memory"
                  ? "temporary (no database)"
                  : "from this diagnostic"}
              {fromSnapshot ? " · browser snapshot" : ""}
            </span>
          </div>
          <CountStrip rows={data.heatmap} audience={audience} />
          {data.mode === "learner" && aggregationNote && (
            <p
              className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-900"
              data-testid="aggregation-note"
            >
              {aggregationNote}
            </p>
          )}
          {data.heatmap.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-500">
              No mastery data yet — finish a diagnostic while signed in.
            </p>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <FilterSelect
                  label="Domain"
                  value={domain}
                  onChange={setDomain}
                  options={["all", ...domains]}
                />
                <FilterSelect
                  label="Band"
                  value={band}
                  onChange={(v) => setBand(v as "all" | GradeBandId)}
                  options={["all", "K-2", "3-5", "6-8", "9-12"]}
                />
                <FilterSelect
                  label={audience === "parent" ? "Trạng thái" : "State"}
                  value={stateFilter}
                  onChange={(v) => setStateFilter(v as "active" | "all" | MasteryState)}
                  options={
                    audience === "parent"
                      ? ["active", "gap", "learning", "mastered"]
                      : ["active", "gap", "learning", "mastered", "all"]
                  }
                  labels={
                    audience === "parent"
                      ? { active: "Chỗ hổng và đang học", gap: "Chỗ hổng", learning: "Đang học", mastered: "Đã vững" }
                      : { active: "Gaps and learning", gap: "Gap", learning: "Learning", mastered: "Mastered", all: "All" }
                  }
                />
              </div>
              {filtered.length === 0 ? (
                <p className="mt-3 text-sm text-zinc-500">No skills match this filter.</p>
              ) : (
                <MasteryHeatmap
                  rows={filtered}
                  selectedId={selected?.lcId}
                  onSelect={setSelected}
                />
              )}
              {selected && (
                <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
                  <p className="text-sm font-semibold text-zinc-900">{selected.description}</p>
                  <p className="mt-1 text-xs text-zinc-600">
                    {selected.code ?? "Skill"} · {STATE_LABEL[selected.summary.state]} ·{" "}
                    {Math.round(selected.summary.mean * 100)}%
                  </p>
                  {practice?.sessionId ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void startPractice(selected.lcId, selected.description)}
                      className="mt-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {busy ? "Preparing…" : "Practice this skill"}
                    </button>
                  ) : (
                    <p className="mt-2 text-xs text-zinc-500">
                      Finish a diagnostic to practice this skill.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
          <Legend />
        </section>
      )}
    </div>
  );
}

export function MasteryHeatmap({
  rows,
  selectedId,
  onSelect,
}: {
  rows: HeatmapRow[];
  selectedId?: string;
  onSelect?: (cell: SelectedCell & { code: string | null }) => void;
}) {
  return (
    <div className="mt-4 space-y-2" role="table" aria-label="Mastery heatmap by standard and learning component">
      {rows.map((row) => (
        <div
          key={row.standardId}
          role="row"
          className="grid grid-cols-[minmax(7rem,10rem)_1fr] items-center gap-3 rounded-lg border border-zinc-100 px-3 py-2"
        >
          <div role="rowheader" title={`${row.description}\n${cellTooltip(row.code ?? "Standard", row.summary)}`}>
            <p className="truncate font-mono text-xs font-semibold text-zinc-800">
              {row.code ?? "—"}
            </p>
            <span
              className={`mt-0.5 inline-block rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${STATE_CHIP[row.summary.state]}`}
            >
              {STATE_LABEL[row.summary.state]} · {Math.round(row.summary.mean * 100)}%
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {row.cells.map((c) => {
              const faded = c.summary.state === "insufficient";
              return (
                <button
                  key={c.lcId}
                  type="button"
                  role="cell"
                  aria-label={cellTooltip(c.description, c.summary).replace(/\n/g, ". ")}
                  title={cellTooltip(c.description, c.summary)}
                  data-state={c.summary.state}
                  onClick={() =>
                    onSelect?.({
                      lcId: c.lcId,
                      description: c.description,
                      code: row.code,
                      summary: c.summary,
                    })
                  }
                  className={`h-9 w-9 rounded-md ${
                    selectedId === c.lcId ? "ring-2 ring-indigo-700 ring-offset-1" : ""
                  } ${faded ? "border border-dashed border-zinc-400" : "border border-white/40"}`}
                  style={{
                    backgroundColor: masteryColor(c.summary.mean),
                    opacity: faded ? 0.35 : 1,
                  }}
                />
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-zinc-600">
      {[0, 0.25, 0.5, 0.75, 1].map((m) => (
        <span key={m} className="inline-flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: masteryColor(m) }} />
          {Math.round(m * 100)}%
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        <span
          className="inline-block h-3 w-3 rounded-sm border border-dashed border-zinc-400"
          style={{ backgroundColor: masteryColor(0.5), opacity: 0.35 }}
        />
        not enough data
      </span>
    </div>
  );
}

export function RootGapPanel({
  reports,
  onPractice,
  canPractice,
  busy,
}: {
  reports: RootGapReport[];
  onPractice?: (componentId: string, skill: string) => void;
  canPractice?: boolean;
  busy?: boolean;
}) {
  if (!reports.length) return null;
  const plan = reports.slice(0, 3);
  return (
    <section
      className="rounded-2xl border border-orange-200 bg-orange-50/50 p-5"
      data-testid="root-gap"
    >
      <h2 className="text-lg font-semibold text-zinc-900">Foundation first</h2>
      <ol className="mt-3 space-y-1 text-sm text-zinc-800">
        {plan.map((r, i) => (
          <li key={`plan-${r.target.standardId}-${i}`} className="flex gap-2">
            <span className="font-semibold text-orange-800">{i + 1}.</span>
            <span>{r.suggestion}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-zinc-500">
        {reports.filter((r) => r.dataSource === "real").length} Learning Commons path
        {reports.filter((r) => r.dataSource === "real").length === 1 ? "" : "s"} ·{" "}
        {reports.filter((r) => r.dataSource === "heuristic").length} heuristic
      </p>
      <p className="mt-1 text-xs text-zinc-600">
        For each gap we look back through earlier standards (Learning Commons links
        first; a guessed link at most one step; never more than 2 grades lower) and
        pick the nearest earlier skill that you answered and still have a gap in. If
        the earlier skills have no answers yet, we suggest a quick check instead of a
        review.
      </p>
      <ul className="mt-3 space-y-3">
        {reports.map((r) => (
          <li
            key={`${r.kind}-${r.root?.standardId ?? "check"}-${r.target.standardId}`}
            data-kind={r.kind}
            className="rounded-xl border border-orange-100 bg-white px-4 py-3"
          >
            <p className="text-sm font-semibold text-orange-950">{r.suggestion}</p>
            {r.root ? (
              <p className="mt-1 text-xs text-zinc-600" title={r.root.description}>
                {r.root.lcDescription ?? r.root.description}
              </p>
            ) : (
              <p className="mt-1 text-xs text-zinc-600">
                No answers yet on {r.checkPrereqs.map((c) => c.label).join(", ")} (the
                skills right before {r.target.label}). Answer the quick check below first.
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px]">
              {r.path
                .slice()
                .reverse()
                .map((p, i, arr) => (
                  <span key={p.standardId} className="inline-flex items-center gap-1">
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono">{p.label}</span>
                    {i < arr.length - 1 && <span className="text-zinc-400">→</span>}
                  </span>
                ))}
              <span
                className={`ml-2 rounded-full border px-2 py-0.5 font-semibold ${
                  r.dataSource === "real"
                    ? "border-indigo-200 bg-indigo-50 text-indigo-800"
                    : "border-amber-300 bg-amber-50 text-amber-900"
                }`}
                title={
                  r.dataSource === "real"
                    ? "Prerequisite path from the Learning Commons Knowledge Graph (buildsTowards / standard alignment)"
                    : "No Knowledge Graph link found: prerequisite guessed as same domain, one grade lower"
                }
              >
                {r.dataSource === "real" ? "Learning Commons progression" : "Heuristic (same domain, lower grade)"}
              </span>
              {r.root && (
                <span className="text-zinc-500">
                  · root: {STATE_LABEL[r.root.state]}
                  {r.root.n > 0 ? ` (${Math.round(r.root.mean * 100)}%, n=${fmt(r.root.n)})` : ""}
                </span>
              )}
            </div>
            {canPractice && (r.root?.lcId || r.diagnostics[0]?.lcId) && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onPractice?.(
                    (r.root?.lcId || r.diagnostics[0]?.lcId) as string,
                    r.root?.lcDescription || r.suggestion,
                  )
                }
                className="mt-2 rounded-lg bg-orange-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {r.kind === "review" ? "Practice root skill" : "Start Foundation Check"}
              </button>
            )}
            {r.diagnostics.length > 0 && (
              <div className="mt-2 rounded-lg bg-zinc-50 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Quick check (no data yet)
                </p>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs text-zinc-700">
                  {r.diagnostics.map((d, i) => (
                    <li key={`${d.lcId}-${i}`}>{d.prompt}</li>
                  ))}
                </ol>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FilterSelect({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  labels?: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-1 text-[11px] text-zinc-600">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-800"
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {labels?.[opt] ?? opt}
          </option>
        ))}
      </select>
    </label>
  );
}

function CountStrip({
  rows,
  audience,
}: {
  rows: HeatmapRow[];
  audience: "learner" | "parent";
}) {
  const counts = { gap: 0, learning: 0, mastered: 0 };
  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.summary.state === "gap") counts.gap += 1;
      if (cell.summary.state === "learning") counts.learning += 1;
      if (cell.summary.state === "mastered") counts.mastered += 1;
    }
  }
  const items =
    audience === "parent"
      ? [
          ["Chỗ hổng", counts.gap, "bg-red-50 text-red-800"],
          ["Đang học", counts.learning, "bg-zinc-100 text-zinc-700"],
          ["Đã vững", counts.mastered, "bg-emerald-50 text-emerald-800"],
        ]
      : [
          ["Gaps", counts.gap, "bg-red-50 text-red-800"],
          ["Learning", counts.learning, "bg-zinc-100 text-zinc-700"],
          ["Solid", counts.mastered, "bg-emerald-50 text-emerald-800"],
        ];
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {items.map(([label, n, tone]) => (
        <div key={String(label)} className={`rounded-xl px-3 py-2 ${tone}`}>
          <p className="text-lg font-semibold">{n}</p>
          <p className="text-[11px]">{label}</p>
        </div>
      ))}
    </div>
  );
}

function DashboardPath({
  reports,
  audience,
  busy,
  canPractice,
  onPractice,
  onToday,
  timeLabel,
}: {
  reports: RootGapReport[];
  audience: "learner" | "parent";
  busy?: boolean;
  canPractice?: boolean;
  onPractice?: (componentId: string, skill: string) => void;
  onToday?: () => void;
  timeLabel?: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const steps = reports.slice(0, 3);
  if (!steps.length) return null;
  const today = steps[0];
  const parent = audience === "parent";
  const todayId = today.root?.lcId || today.diagnostics[0]?.lcId;
  const source =
    today.dataSource === "real"
      ? parent
        ? "Theo bản đồ kiến thức"
        : "Learning Commons path"
      : parent
        ? "Ước lượng, cùng chủ đề lớp dưới"
        : "Estimated, same topic one grade lower";
  return (
    <section className="rounded-2xl border border-red-100 bg-white p-5 shadow-sm" data-testid="dashboard-path">
      <p className="text-xs font-semibold uppercase tracking-wide text-red-700">
        {parent ? "Hôm nay nên ôn" : "Start here"}
      </p>
      <h2 className="mt-1 text-xl font-semibold text-zinc-900">{today.suggestion}</h2>
      <p className="mt-1 text-xs text-zinc-500">{source}</p>
      {timeLabel && <p className="mt-1 text-sm text-zinc-700">{timeLabel}</p>}
      <div className="mt-4 flex flex-col gap-2 md:flex-row md:items-stretch">
        {steps.map((step, i) => (
          <div key={`${step.target.standardId}-${i}`} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              className={`w-full rounded-xl border px-3 py-3 text-left ${
                i === 0
                  ? "border-red-200 bg-red-50"
                  : "border-zinc-200 bg-zinc-50 text-zinc-500"
              }`}
            >
              <p className="text-[11px] font-semibold">{i === 0 ? (parent ? "Hôm nay" : "Today") : `${i + 1}`}</p>
              <p className="mt-1 text-sm font-medium text-zinc-900">{step.root?.label || step.target.label}</p>
            </button>
            {i < steps.length - 1 && <span className="hidden text-zinc-300 md:inline">→</span>}
          </div>
        ))}
      </div>
      {open !== null && steps[open] && (
        <p className="mt-3 text-sm text-zinc-700">{steps[open].suggestion}</p>
      )}
      {parent ? (
        <button
          type="button"
          onClick={onToday}
          className="mt-4 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white"
        >
          Tải bước này
        </button>
      ) : (
        canPractice &&
        todayId && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onPractice?.(todayId, today.root?.lcDescription || today.suggestion)}
            className="mt-4 rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Preparing…" : "Practice this step"}
          </button>
        )
      )}
    </section>
  );
}

function PracticePanel({
  skill,
  questions,
  answers,
  note,
  outcome,
  busy,
  onPractice,
  onAnswer,
  onSubmit,
  onClose,
}: {
  skill: string;
  questions: PracticeQuestion[];
  answers: Record<string, string>;
  note: string | null;
  outcome: PracticeOutcome | null;
  busy: boolean;
  onPractice: (componentId: string, skill: string) => void;
  onAnswer: (id: string, value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  return (
    <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Practice</h2>
          <p className="mt-1 text-sm text-zinc-600">{skill}</p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-zinc-500">
          Close
        </button>
      </div>
      <ol className="mt-4 space-y-4">
        {questions.map((q, i) => (
          <li key={q.id}>
            <p className="text-sm font-medium text-zinc-900">
              {i + 1}. {q.question}
            </p>
            {q.options && q.options.length > 0 ? (
              <div className="mt-2 space-y-1">
                {q.options.map((opt) => (
                  <label key={opt} className="flex items-start gap-2 text-sm text-zinc-700">
                    <input
                      type="radio"
                      name={q.id}
                      checked={answers[q.id] === opt}
                      onChange={() => onAnswer(q.id, opt)}
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
            ) : (
              <input
                value={answers[q.id] ?? ""}
                onChange={(e) => onAnswer(q.id, e.target.value)}
                className="mt-2 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                placeholder="Your answer"
              />
            )}
          </li>
        ))}
      </ol>
      <button
        type="button"
        disabled={busy}
        onClick={onSubmit}
        className="mt-4 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Saving…" : "Check and save"}
      </button>
      {note && <p className="mt-2 text-sm text-zinc-700">{note}</p>}
      {outcome && <OutcomeSummary outcome={outcome} busy={busy} onPractice={onPractice} />}
    </section>
  );
}

function pct(x: number) {
  return `${Math.round(x * 100)}%`;
}

function OutcomeSummary({
  outcome,
  busy,
  onPractice,
}: {
  outcome: PracticeOutcome;
  busy: boolean;
  onPractice: (componentId: string, skill: string) => void;
}) {
  const m = outcome.mastery;
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-indigo-50 p-3 text-sm text-zinc-800" data-testid="practice-outcome">
      {m && (
        <p>
          Your map: {pct(m.before.mean)} → {pct(m.after.mean)} ({m.before.state} → {m.after.state}
          ) {m.transition === "improved" ? "⬆" : m.transition === "declined" ? "⬇" : "="}
        </p>
      )}
      {outcome.misconceptions.length > 0 && (
        <div>
          <p className="font-medium">Watch out for this common mistake:</p>
          <ul className="list-disc pl-5 text-zinc-700">
            {outcome.misconceptions.map((h) => (
              <li key={h.id}>{h.description}</li>
            ))}
          </ul>
        </div>
      )}
      {outcome.next && (
        <div className="flex flex-wrap items-center gap-2" data-testid="practice-next">
          <span>
            Next up: <strong>{outcome.next.description}</strong> —{" "}
            {REASON_LABEL[outcome.next.reason] ?? outcome.next.reason}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => onPractice(outcome.next!.lcId, outcome.next!.description)}
            className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Practice it
          </button>
        </div>
      )}
    </div>
  );
}

function DuePracticePanel({
  queue,
  outcome,
  busy,
  onPractice,
  onDismissOutcome,
}: {
  queue: PracticeQueueItem[];
  outcome: PracticeOutcome | null;
  busy: boolean;
  onPractice: (componentId: string, skill: string) => void;
  onDismissOutcome: () => void;
}) {
  if (queue.length === 0 && !outcome) return null;
  return (
    <section
      className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-5 shadow-sm"
      data-testid="practice-due"
    >
      {outcome && (
        <div className="mb-3">
          <OutcomeSummary outcome={outcome} busy={busy} onPractice={onPractice} />
          <button type="button" onClick={onDismissOutcome} className="mt-1 text-xs text-zinc-500">
            Dismiss
          </button>
        </div>
      )}
      {queue.length > 0 && (
        <>
          <h2 className="text-lg font-semibold">Practice next</h2>
          <p className="mt-1 text-xs text-zinc-600">
            Picked from your skill map: gaps and skills still being learned come first, when it is
            time to review them.
          </p>
          <ul className="mt-3 space-y-2">
            {queue.map((q, i) => (
              <li key={q.lcId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <span className="font-medium text-zinc-900">{q.description}</span>{" "}
                  <span className="text-xs text-zinc-500">
                    {REASON_LABEL[q.reason] ?? q.reason} · {pct(q.mean)}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPractice(q.lcId, q.description)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-50 ${
                    i === 0 ? "bg-indigo-600 text-white" : "border border-indigo-300 text-indigo-700"
                  }`}
                >
                  Practice
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { FlowStepper } from "@/components/FlowStepper";
import { LcMasterySection } from "@/components/LcMasterySection";
import { useSessionValue } from "@/lib/use-session-value";

export default function ProgressPage() {
  const [code, setCode] = useState(
    () =>
      (typeof window !== "undefined" &&
        sessionStorage.getItem("learnerCode")) ||
      "",
  );
  const [pin, setPin] = useState("");
  const [view, setView] = useState<{
    publicCode: string;
    currentGrade?: string;
    sessionCount: number;
    mastered: number;
    emerging: number;
    coverageHistory: Array<{
      at: string;
      grade: string;
      overallPct: number;
      sessionId: string;
    }>;
    recentMastery: Array<{
      componentId: string;
      status: string;
      correct: number;
      attempts: number;
      lastAt: string;
      lastGrade: string;
    }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // sessionStorage-backed values are read during render (no setState in effects);
  // a fresh sign-in on this page overrides them until the next reload.
  const storedLearnerId = useSessionValue("learnerId");
  const storedLearnerToken = useSessionValue("learnerToken");
  const [signIn, setSignIn] = useState<{ id: string | null; token: string | null } | null>(null);
  const learnerId = signIn
    ? signIn.id
    : storedLearnerId && storedLearnerToken
      ? storedLearnerId
      : null;
  const learnerToken = signIn
    ? signIn.token
    : storedLearnerId && storedLearnerToken
      ? storedLearnerToken
      : null;
  const savedJurisdiction = useSessionValue("selectedJurisdiction");
  const resultsPayloadRaw = useSessionValue("resultsPayload");
  const lastSessionId = useMemo(() => {
    try {
      const parsed = resultsPayloadRaw
        ? (JSON.parse(resultsPayloadRaw) as { sessionId?: string })
        : null;
      return parsed?.sessionId || undefined;
    } catch {
      return undefined; // ignore a bad snapshot
    }
  }, [resultsPayloadRaw]);
  const [goalCode, setGoalCode] = useState("");
  const [goalDate, setGoalDate] = useState("");
  const [goalNote, setGoalNote] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [goalTick, setGoalTick] = useState(0);
  const [joinCode, setJoinCode] = useState("");
  const [classNote, setClassNote] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<
    Array<{ className: string; skill: string; note: string | null }>
  >([]);

  useEffect(() => {
    const id = sessionStorage.getItem("learnerId");
    const token = sessionStorage.getItem("learnerToken");
    if (id && token) void loadAssignments(id, token);
  }, []);

  async function loadAssignments(id: string, token: string) {
    try {
      const res = await fetch("/api/classroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mine", learnerId: id, learnerToken: token }),
      });
      const json = await res.json();
      if (!res.ok) return;
      const rows = Array.isArray(json.classes) ? json.classes : [];
      setAssignments(
        rows.flatMap((c: { name?: string; assignments?: Array<{ skill?: string; note?: string | null }> }) =>
          (c.assignments ?? []).map((a) => ({
            className: String(c.name ?? "Class"),
            skill: String(a.skill ?? ""),
            note: a.note ?? null,
          })),
        ),
      );
    } catch {
      // class list is optional
    }
  }

  async function joinClass() {
    if (!learnerId || !learnerToken) {
      setClassNote("Sign in with your learner code and PIN first.");
      return;
    }
    setClassNote(null);
    try {
      const res = await fetch("/api/classroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join",
          joinCode,
          learnerId,
          learnerToken,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not join");
      setClassNote(`Joined ${json.className}.`);
      await loadAssignments(learnerId, learnerToken);
    } catch (err) {
      setClassNote(err instanceof Error ? err.message : String(err));
    }
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/learners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", code, pin }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Failed");
      setView(j.view);
      setSignIn({ id: j.learnerId, token: j.learnerToken ?? null });
      sessionStorage.setItem("learnerId", j.learnerId);
      if (j.learnerToken) sessionStorage.setItem("learnerToken", j.learnerToken);
      sessionStorage.setItem("learnerCode", j.publicCode);
    } catch (e) {
      setView(null);
      setSignIn({ id: null, token: null });
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-6 px-6 py-12">
      <FlowStepper step="progress" />
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
          Long-term mastery
        </p>
        <h1 className="text-3xl font-semibold text-zinc-900">Your progress</h1>
        <p className="mt-1 text-sm text-zinc-600">
          Sign in with learner code + PIN to see mastery across diagnostics.
          {savedJurisdiction
            ? ` Last check followed ${savedJurisdiction}.`
            : ""}
        </p>
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="MATH-XXXXXX"
            className="rounded-xl border border-zinc-300 px-3 py-2 text-sm"
          />
          <input
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN"
            type="password"
            className="rounded-xl border border-zinc-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => load()}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {loading ? "Loading…" : "Open progress"}
          </button>
        </div>
        {error && (
          <p className="mt-3 text-sm text-red-600">{error}</p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            placeholder="CLS-XXXXXXXXXXXX"
            className="rounded-xl border border-zinc-300 px-3 py-2 font-mono text-sm"
          />
          <button
            type="button"
            onClick={() => void joinClass()}
            className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold"
          >
            Join class
          </button>
        </div>
        {classNote && <p className="mt-2 text-sm text-zinc-700">{classNote}</p>}
        {assignments.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {assignments.map((a) => (
              <li key={`${a.className}-${a.skill}`} className="rounded-lg bg-amber-50 px-3 py-2">
                Assigned by {a.className}: {a.skill}
                {a.note ? ` — ${a.note}` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>

      {learnerId && learnerToken && (
        <form
          className="rounded-2xl border border-zinc-200 bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void (async () => {
              setGoalNote(null);
              const res = await fetch("/api/goals", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "set",
                  learnerId,
                  learnerToken,
                  standardCode: goalCode,
                  deadline: goalDate,
                }),
              });
              const json = await res.json();
              if (!res.ok) {
                setGoalNote(json.suggestions?.length ? `${json.error} ${json.suggestions.join(", ")}` : json.error);
                return;
              }
              setGoalNote(`Đã lưu mục tiêu ${json.goal?.targetCode}.`);
              setGoalTick((n) => n + 1);
            })();
          }}
        >
          <h2 className="font-semibold">Mục tiêu</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <input value={goalCode} onChange={(e) => setGoalCode(e.target.value)} placeholder="4.NF.A.1" className="rounded-xl border border-zinc-300 px-3 py-2 text-sm" />
            <input value={goalDate} onChange={(e) => setGoalDate(e.target.value)} type="date" className="rounded-xl border border-zinc-300 px-3 py-2 text-sm" />
            <button type="submit" className="min-h-11 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Lưu</button>
          </div>
          {goalNote && <p className="mt-2 text-sm text-zinc-700">{goalNote}</p>}
          <button
            type="button"
            className="mt-3 text-sm font-semibold text-indigo-700"
            onClick={() => {
              void (async () => {
                const res = await fetch("/api/time/estimate", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    learnerId,
                    learnerToken,
                    grade: view?.currentGrade || view?.coverageHistory?.[0]?.grade || undefined,
                    standardCode: goalCode || undefined,
                  }),
                });
                const json = await res.json();
                setEstimate(res.ok ? json.estimate?.label : json.error);
              })();
            }}
          >
            Ước tính thời gian
          </button>
          {estimate && <p className="mt-1 text-sm text-zinc-600">{estimate}</p>}
        </form>
      )}

      {learnerId && !view && (
        <LcMasterySection
          request={{
            learnerId,
            learnerToken: learnerToken ?? undefined,
            jurisdiction: savedJurisdiction ?? undefined,
            refreshToken: goalTick,
          }}
          storageKey={`amc.lcMastery.v1.${learnerId}`}
          title="Your mastery map"
          practice={{
            sessionId: lastSessionId,
            learnerId,
            learnerToken: learnerToken ?? undefined,
          }}
        />
      )}

      {view && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
            <p className="font-mono text-lg font-semibold text-indigo-950">
              {view.publicCode}
            </p>
            <p className="mt-1 text-sm text-zinc-700">
              Grade focus: {view.currentGrade ?? "—"} · Sessions:{" "}
              {view.sessionCount} · Mastered skills: {view.mastered} · Emerging:{" "}
              {view.emerging}
            </p>
          </div>

          {learnerId && (
            <LcMasterySection
              request={{
                learnerId,
                learnerToken: learnerToken ?? undefined,
                jurisdiction: savedJurisdiction ?? undefined,
                refreshToken: goalTick,
              }}
              storageKey={`amc.lcMastery.v1.${learnerId}`}
              title="Your mastery map"
              practice={{
                sessionId:
                  [...view.coverageHistory].sort((a, b) =>
                    b.at.localeCompare(a.at),
                  )[0]?.sessionId ?? lastSessionId,
                learnerId,
                learnerToken: learnerToken ?? undefined,
              }}
            />
          )}

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h2 className="font-semibold">Coverage history</h2>
            {view.coverageHistory.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-500">
                No coverage snapshots yet — finish a diagnostic while signed in.
              </p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {view.coverageHistory
                  .slice()
                  .reverse()
                  .map((c) => (
                    <li
                      key={`${c.sessionId}-${c.at}`}
                      className="flex justify-between rounded-lg border border-zinc-100 px-3 py-2"
                    >
                      <span>
                        Grade {c.grade} · {new Date(c.at).toLocaleString()}
                      </span>
                      <span className="font-semibold">{c.overallPct}%</span>
                    </li>
                  ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h2 className="font-semibold">Recent skill mastery</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {view.recentMastery.map((m) => (
                <li
                  key={m.componentId}
                  className="rounded-lg border border-zinc-100 px-3 py-2"
                >
                  <div className="flex justify-between gap-2">
                    <span className="font-mono text-xs text-zinc-500">
                      {m.componentId.slice(0, 8)}…
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        m.status === "mastered"
                          ? "text-emerald-700"
                          : "text-amber-800"
                      }`}
                    >
                      {m.status}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600">
                    {m.correct}/{m.attempts} · grade {m.lastGrade} ·{" "}
                    {new Date(m.lastAt).toLocaleDateString()}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <Link href="/" className="text-sm font-medium text-indigo-600 underline">
        ← Home
      </Link>
    </main>
  );
}

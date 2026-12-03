"use client";

import Link from "next/link";
import { useState } from "react";
import { apiFetch } from "@/lib/client-api-key";
import { GRADE_BANDS } from "@/lib/grades";

type Roster = {
  name: string;
  joinCode: string;
  gradeBand: string | null;
  jurisdiction: string | null;
  students: Array<{ publicCode: string; grade: string | null; gapCount: number }>;
  sharedGaps: Array<{ label: string; count: number; componentId: string | null; kind: string }>;
  assignments: Array<{ id: string; skill: string; note: string | null }>;
  focusLesson: string | null;
  focusSkill: string | null;
};

export default function ClassroomPage() {
  const [name, setName] = useState("Period 1 math");
  const [gradeBand, setGradeBand] = useState("3-5");
  const [jurisdiction, setJurisdiction] = useState("Multi-State");
  const [teacherCode, setTeacherCode] = useState("");
  const [created, setCreated] = useState<{ joinCode: string; teacherCode: string } | null>(null);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [skill, setSkill] = useState("");
  const [componentId, setComponentId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(body: Record<string, unknown>) {
    const res = await fetch("/api/classroom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Request failed");
    return json;
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const json = await post({ action: "create", name, gradeBand, jurisdiction });
      setCreated({ joinCode: json.joinCode, teacherCode: json.teacherCode });
      setTeacherCode(json.teacherCode);
      sessionStorage.setItem("amc.teacherClassCode", json.teacherCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function openRoster(code = teacherCode) {
    setBusy(true);
    setError(null);
    try {
      const json = await post({ action: "roster", teacherCode: code });
      setRoster(json as Roster);
      sessionStorage.setItem("amc.teacherClassCode", code);
    } catch (err) {
      setRoster(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function assign(gap?: { label: string; componentId: string | null }) {
    const nextSkill = gap?.label || skill;
    const nextId = gap?.componentId || componentId;
    if (!nextSkill) return;
    setBusy(true);
    setError(null);
    try {
      await post({
        action: "assign",
        teacherCode,
        skill: nextSkill,
        componentId: nextId || nextSkill,
        note: "Assigned from the class dashboard",
      });
      await openRoster();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function focusLesson() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/classroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "focus-lesson", teacherCode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not write the lesson");
      await openRoster();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const json = await post({ action: "export", teacherCode });
      const blob = new Blob([json.markdown], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "class-focus.md";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-12">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
          Classroom
        </p>
        <h1 className="text-3xl font-semibold text-zinc-900">One class, shared gaps</h1>
        <p className="mt-1 text-sm text-zinc-600">
          Students join with the class code. Only the teacher code opens this roster.
        </p>
      </div>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Create a class</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-sm"
            placeholder="Class name"
          />
          <select
            value={gradeBand}
            onChange={(e) => setGradeBand(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-sm"
          >
            {GRADE_BANDS.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
          <input
            value={jurisdiction}
            onChange={(e) => setJurisdiction(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 text-sm"
            placeholder="Jurisdiction"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Create
          </button>
        </div>
        {created && (
          <div className="mt-3 rounded-xl bg-violet-50 p-3 text-sm text-violet-950">
            <p>Student join code: <strong className="font-mono">{created.joinCode}</strong></p>
            <p className="mt-1">Teacher code (save this): <strong className="font-mono">{created.teacherCode}</strong></p>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold">Open roster</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={teacherCode}
            onChange={(e) => setTeacherCode(e.target.value)}
            className="rounded-xl border border-zinc-300 px-3 py-2 font-mono text-sm"
            placeholder="TCH-XXXXXXXX"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void openRoster()}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Open
          </button>
        </div>
      </section>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {roster && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-violet-100 bg-violet-50/50 p-5">
            <h2 className="text-xl font-semibold">{roster.name}</h2>
            <p className="mt-1 text-sm text-zinc-700">
              Join code <span className="font-mono font-semibold">{roster.joinCode}</span>
              {roster.gradeBand ? ` · ${roster.gradeBand}` : ""}
              {roster.jurisdiction ? ` · ${roster.jurisdiction}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void focusLesson()} className="rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                Generate class focus lesson
              </button>
              <button type="button" disabled={busy} onClick={() => void download()} className="rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-semibold text-violet-900">
                Download Markdown
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-orange-200 bg-white p-5">
            <h3 className="font-semibold">Shared gaps</h3>
            {roster.sharedGaps.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-500">No shared gaps yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {roster.sharedGaps.map((gap) => (
                  <li key={gap.label} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-100 px-3 py-2 text-sm">
                    <span>{gap.label} · {gap.count} student{gap.count === 1 ? "" : "s"}</span>
                    <button type="button" disabled={busy || !gap.componentId} onClick={() => void assign(gap)} className="rounded-lg bg-orange-700 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50">
                      Assign practice
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <h3 className="font-semibold">Students</h3>
            <ul className="mt-3 space-y-1 text-sm">
              {roster.students.map((s) => (
                <li key={s.publicCode} className="flex justify-between rounded-lg border border-zinc-100 px-3 py-2">
                  <span className="font-mono">{s.publicCode}</span>
                  <span className="text-zinc-600">Grade {s.grade ?? "—"} · {s.gapCount} gap{s.gapCount === 1 ? "" : "s"}</span>
                </li>
              ))}
              {roster.students.length === 0 && <li className="text-zinc-500">No students yet.</li>}
            </ul>
          </div>

          {roster.focusLesson && (
            <pre className="overflow-auto rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-800">
              {roster.focusLesson}
            </pre>
          )}
        </section>
      )}

      <Link href="/teacher" className="text-sm font-medium text-indigo-600 underline">
        ← One-student teacher view
      </Link>
    </main>
  );
}

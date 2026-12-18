"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ApiKeyPanel } from "@/components/ApiKeyPanel";
import { LcMasterySection, type MasteryApiResponse } from "@/components/LcMasterySection";
import { apiErrorMessage, apiFetch } from "@/lib/client-api-key";
import { glossaryForText, glossaryMarkdown } from "@/lib/math-glossary";
import {
  buildParentMarkdown,
  downloadMarkdown,
  studySheetMarkdown,
} from "@/lib/parent-export";
import { forgetLearnerCode, readRememberedLearnerCode, rememberLearnerCode } from "@/lib/learner-code";
import { estimateStudyMinutes, formatStudyTime } from "@/lib/study-time";

type LearnerView = {
  publicCode: string;
  currentGrade?: string;
  jurisdiction?: string;
  sessionCount: number;
  coverageHistory: Array<{ at: string; sessionId: string; grade: string; overallPct: number }>;
};

const subscribeNone = () => () => {};

export default function ParentPage() {
  // The remembered code is read from storage without an effect (hydration-safe).
  const savedCode = useSyncExternalStore(subscribeNone, readRememberedLearnerCode, () => "");
  const [typedCode, setCode] = useState<string | null>(null);
  const code = typedCode ?? savedCode;
  const [pin, setPin] = useState("");
  const [view, setView] = useState<LearnerView | null>(null);
  const [learnerId, setLearnerId] = useState<string | null>(null);
  const [learnerToken, setLearnerToken] = useState<string | null>(null);
  const [parentSetupToken, setParentSetupToken] = useState<string | null>(null);
  const [mastery, setMastery] = useState<MasteryApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sheetPreview, setSheetPreview] = useState<{
    title: string;
    timeLabel: string;
    terms: Array<{ en: string; vi: string; inThisPiece: string }>;
  } | null>(null);
  const [rememberedNow, setRemembered] = useState(false);
  const remembered = rememberedNow || savedCode !== "";

  async function openProgress() {
    setLoading(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/learners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", role: "parent", code, pin }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not open this learner");
      setView(json.view);
      setLearnerId(json.learnerId);
      setLearnerToken(json.learnerToken);
      setParentSetupToken(json.parentSetupToken ?? null);
      const savedCode = String(json.view?.publicCode || code).trim();
      if (savedCode) {
        setCode(savedCode);
        rememberLearnerCode(savedCode);
        setRemembered(true);
      }
      const mapRes = await fetch("/api/mastery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learnerId: json.learnerId,
          learnerToken: json.learnerToken,
          jurisdiction: json.view?.jurisdiction,
        }),
      });
      const map = await mapRes.json();
      if (!mapRes.ok) throw new Error(map.error || "Could not load the map");
      setMastery(map as MasteryApiResponse);
    } catch (err) {
      setView(null);
      setMastery(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function downloadNotes() {
    if (!view) return;
    const gaps = (mastery?.rootGaps ?? []).map((gap) => ({
      suggestion: gap.suggestion,
      kind: gap.kind,
      dataSource: gap.dataSource,
      rootLabel: gap.root?.label ?? null,
      prompts: gap.diagnostics.map((d) => d.prompt),
    }));
    downloadMarkdown(
      `${view.publicCode}-progress.md`,
      buildParentMarkdown({
        publicCode: view.publicCode,
        grade: view.currentGrade,
        jurisdiction: view.jurisdiction,
        gaps,
      }),
    );
  }

  async function downloadSheet() {
    if (!view || !mastery) return;
    const sessionId = [...view.coverageHistory].sort((a, b) => b.at.localeCompare(a.at))[0]
      ?.sessionId;
    const gap = mastery.rootGaps.find((g) => g.root?.lcId || g.diagnostics[0]?.lcId);
    const componentId = gap?.root?.lcId || gap?.diagnostics[0]?.lcId;
    if (!sessionId || !componentId) {
      setNote("Chưa có bài chẩn đoán đã đăng nhập, nên chưa tạo được tờ ôn. Hãy để con làm bài khi đã đăng nhập bằng mã này, hoặc tải ghi chú tiến độ.");
      return;
    }
    setLoading(true);
    setNote(null);
    try {
      const res = await apiFetch("/api/study-sheet/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, componentId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(apiErrorMessage(json, "Study sheet failed"));
      const sheet = json.sheet;
      const text = [sheet.keyIdea, sheet.workedExample?.problem, ...(sheet.commonMistakes ?? [])].join(" ");
      const terms = glossaryForText(text);
      const timeLabel = formatStudyTime(
        estimateStudyMinutes({
          grade: view.currentGrade || "4",
          workedExamples: 1,
          practiceItems: sheet.tryOnYourOwnTips?.length ?? 2,
          foundationGap: true,
        }),
      );
      setSheetPreview({ title: String(sheet.title || "Tờ ôn"), timeLabel, terms });
      const filename = `${view.publicCode}-study-sheet.md`;
      downloadMarkdown(
        filename,
        studySheetMarkdown({
          ...sheet,
          timeLabel,
          glossary: glossaryMarkdown(terms),
        }),
      );
      setNote(`Đã tạo tờ ôn và tải ${filename} vào thư mục Downloads. Tóm tắt cũng hiện ngay bên dưới.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function copyShare() {
    if (!view) return;
    const text = `Open the parent view and sign in with ${view.publicCode}. The PIN stays with the family.`;
    void navigator.clipboard.writeText(text);
    setNote("Copied a share note. It does not include the PIN.");
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-12">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
          Cha mẹ
        </p>
        <h1 className="text-3xl font-semibold text-zinc-900">Xem tiến độ của con</h1>
        <p className="mt-1 text-sm text-zinc-600">
          Nhập mã học sinh và PIN. Trang này không quản lý lớp và không giao bài.
        </p>
      </div>
      <ApiKeyPanel compact />
      <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Mã học sinh MATH-XXXXXX"
            autoComplete="username"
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
            onClick={() => void openProgress()}
            className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {loading ? "Đang mở…" : "Mở tiến độ"}
          </button>
        </div>
        {remembered && !view && (
          <p className="mt-3 text-sm text-zinc-600">
            Mã học sinh đã được điền lại từ lần trước. PIN không được lưu, hãy nhập PIN rồi bấm Mở tiến độ.{" "}
            <button
              type="button"
              data-testid="forget-learner-code"
              onClick={() => {
                forgetLearnerCode();
                setCode("");
                setRemembered(false);
              }}
              className="font-semibold text-indigo-700 underline"
            >
              Không phải bạn? Xoá mã này / Not you? Forget this code
            </button>
          </p>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </section>

      {view && learnerId && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-5">
            <p className="font-mono text-lg font-semibold">{view.publicCode}</p>
            <p className="mt-1 text-sm text-zinc-700">
              Grade {view.currentGrade ?? "—"} · {view.sessionCount} session
              {view.sessionCount === 1 ? "" : "s"}
              {view.jurisdiction ? ` · ${view.jurisdiction}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={downloadNotes} className="rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white">
                Tải ghi chú
              </button>
              <button type="button" disabled={loading} onClick={() => void downloadSheet()} className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900">
                Tải tờ ôn
              </button>
              <p className="w-full text-xs text-zinc-600">
                Tờ ôn không mở trang mới. File .md tải về thư mục Downloads, và tóm tắt hiện ngay bên dưới.
              </p>
              <button type="button" onClick={copyShare} className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold">
                Sao chép lời chia sẻ
              </button>
            </div>
            {note && <p className="mt-2 text-sm text-zinc-700">{note}</p>}
          </div>
          {mastery && (
            <>
            {sheetPreview && (
              <section className="rounded-2xl border border-zinc-200 bg-white p-5">
                <h2 className="font-semibold">Tờ ôn: {sheetPreview.title}</h2>
                <p className="mt-1 text-sm text-zinc-700">{sheetPreview.timeLabel}</p>
                {sheetPreview.terms.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm">
                    {sheetPreview.terms.map((term) => (
                      <li key={term.en}>
                        <span className="font-medium">{term.en}</span> — {term.vi}. Trong bài này: {term.inThisPiece}.
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {learnerId && learnerToken && (
              <form
                className="rounded-2xl border border-zinc-200 bg-white p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  void (async () => {
                    const res = await fetch("/api/goals", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "set",
                        learnerId,
                        learnerToken,
                        standardCode: String(data.get("code") ?? ""),
                        deadline: String(data.get("deadline") ?? ""),
                        parentPin: String(data.get("parentPin") ?? ""),
                        parentSetupToken: parentSetupToken ?? undefined,
                      }),
                    });
                    const json = await res.json();
                    setNote(res.ok ? `Đã khóa mục tiêu ${json.goal?.targetCode}.` : json.error);
                  })();
                }}
              >
                <h2 className="font-semibold">Mục tiêu của phụ huynh</h2>
                <p className="mt-1 text-sm text-zinc-600">PIN riêng để con không tự đổi mục tiêu.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input name="code" placeholder="8.EE.B.5" className="rounded-xl border border-zinc-300 px-3 py-2 text-sm" />
                  <input name="deadline" type="date" className="rounded-xl border border-zinc-300 px-3 py-2 text-sm" />
                  <input name="parentPin" inputMode="numeric" placeholder="PIN 4–6 số" className="rounded-xl border border-zinc-300 px-3 py-2 text-sm" />
                  <button type="submit" className="min-h-11 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Lưu</button>
                </div>
              </form>
            )}
            <LcMasterySection
              request={{ learnerId, learnerToken: learnerToken ?? undefined }}
              snapshot={mastery}
              audience="parent"
              onToday={downloadNotes}
              timeLabel={formatStudyTime(
                estimateStudyMinutes({
                  grade: view.currentGrade || "4",
                  workedExamples: 1,
                  practiceItems: 2,
                  foundationGap: true,
                }),
              )}
              title="Bản đồ kỹ năng"
            />
            </>
          )}
        </section>
      )}

      <Link href="/" className="text-sm font-medium text-indigo-600 underline">
        ← Home
      </Link>
    </main>
  );
}

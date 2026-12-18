"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DemoBanner } from "@/components/DemoBanner";
import { FlowStepper } from "@/components/FlowStepper";
import { apiErrorMessage, apiFetch } from "@/lib/client-api-key";
import { useSessionJson } from "@/lib/use-session-json";
import {
  useTimeIdentity,
  useTimeLoggingEnabled,
  useTimeOnTask,
} from "@/lib/use-time-on-task";
import { scoreDemoAnswers } from "@/lib/demo";
import type { DiagnosticQuestion, DiagnosticTest } from "@/lib/types/quiz";

type GradeResponse = {
  sessionId: string;
  result: unknown;
  coverage?: unknown;
  learnerLinked?: boolean;
};

export default function TestPage() {
  const router = useRouter();
  const { value: test, missing } = useSessionJson<DiagnosticTest>("diagnosticTest");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qbankOn, setQbankOn] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("wrong_answer");
  const [reportNote, setReportNote] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (active && cfg?.qbankMode === "on") setQbankOn(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  // Once the server has graded (and saved) this attempt, a retry after a
  // roadmap failure must only retry the roadmap: grading again wrote a second
  // session and duplicate mastery evidence. Answers are locked from then on.
  const [graded, setGraded] = useState<GradeResponse | null>(null);

  // B-2: /test can be restored from the router cache with the state of an earlier test (demo:
  // last question, "Scoring…" stuck). Reset the per-test state whenever the stored test changes.
  const testKey = test ? JSON.stringify(test) : null;
  const [seenTestKey, setSeenTestKey] = useState(testKey);
  if (seenTestKey !== testKey) {
    setSeenTestKey(testKey);
    if (testKey !== null) {
      setAnswers({});
      setIndex(0);
      setSubmitting(false);
      setError(null);
      setGraded(null);
    }
  }

  // Redirect from an effect: calling router.replace during render hangs the page.
  useEffect(() => {
    if (missing) router.replace("/");
  }, [missing, router]);

  const question = useMemo(
    () => (test ? test.questions[index] : null),
    [test, index],
  );

  // T1: time-on-task for real diagnostics only (Demo must not call APIs).
  const timeEnabled = useTimeLoggingEnabled();
  const timeIdentity = useTimeIdentity();
  const timedQuestion = question;
  const time = useTimeOnTask({
    surface: "diagnostic",
    itemKey: timedQuestion?.id ?? "none",
    lcId: timedQuestion?.target_component_id ?? null,
    itemNo: index + 1,
    ...timeIdentity,
    enabled: timeEnabled && !Boolean((test as { demo?: boolean } | null)?.demo),
  });

  if (!test || !question) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-16 text-zinc-500">
        Loading test…
      </main>
    );
  }

  const currentTest = test;
  const currentQuestion = question;
  const progress = Math.round(
    ((index + 1) / currentTest.questions.length) * 100,
  );

  function setAnswer(value: string) {
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: value }));
  }

  async function submitAll() {
    time.markOutcome("viewed");
    setSubmitting(true);
    setError(null);
    const demoTest = currentTest as DiagnosticTest & {
      demo?: boolean;
      roadmap?: unknown;
      mastery?: unknown;
      practice?: unknown;
      snappedFrom?: string;
      sourceNote?: string;
    };
    if (demoTest.demo) {
      // Demo sample packs carry their own answers (client-side scoring only);
      // real diagnostics never do (answer key stays on the server, C3).
      const scored = scoreDemoAnswers(
        currentTest.questions.filter(
          (q): q is DiagnosticQuestion => typeof q.correct_answer === "string",
        ),
        Object.entries(answers).map(([questionId, answer]) => ({ questionId, answer })),
        currentTest.components,
      );
      sessionStorage.setItem(
        "resultsPayload",
        JSON.stringify({
          demo: true,
          sessionId: "demo",
          result: { ...scored, grade: currentTest.grade },
          roadmap: demoTest.roadmap,
          mastery: demoTest.mastery,
          demoPractice: demoTest.practice,
          demoNote: demoTest.snappedFrom
            ? `Showing the Grade ${currentTest.grade} sample because Grade ${demoTest.snappedFrom} has no saved pack.`
            : undefined,
        }),
      );
      router.push("/results");
      return;
    }
    try {
      const learnerId =
        (currentTest as { learnerId?: string }).learnerId ||
        sessionStorage.getItem("learnerId") ||
        undefined;
      let data = graded;
      if (!data) {
        const payload = {
          grade: currentTest.grade,
          jurisdiction:
            (currentTest as { jurisdiction?: string }).jurisdiction ||
            undefined,
          learnerId,
          learnerToken: sessionStorage.getItem("learnerToken") || undefined,
          questions: currentTest.questions,
          answerKey: currentTest.answerKey,
          components: currentTest.components,
          answers: Object.entries(answers).map(([questionId, answer]) => ({
            questionId,
            answer,
          })),
        };
        const res = await apiFetch("/api/diagnostic/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(apiErrorMessage(json, "Grading failed"));
        data = json as GradeResponse;
        setGraded(data);
      }

      const roadRes = await apiFetch("/api/roadmap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: data.sessionId }),
      });
      const roadData = await roadRes.json();
      if (!roadRes.ok) throw new Error(apiErrorMessage(roadData, "Roadmap failed"));

      sessionStorage.setItem(
        "resultsPayload",
        JSON.stringify({
          sessionId: data.sessionId,
          result: data.result,
          roadmap: roadData.roadmap,
          coverage: data.coverage ?? null,
          learnerNotSaved: learnerId && data.learnerLinked === false ? true : undefined,
        }),
      );
      router.push("/results");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  function next() {
    if (index < currentTest.questions.length - 1) {
      time.markOutcome("viewed");
      setIndex((i) => i + 1);
      return;
    }
    void submitAll();
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-6 px-6 py-12">
      {(currentTest as { demo?: boolean }).demo && <DemoBanner />}
      <FlowStepper step="check" />
      {(currentTest as { jurisdictionSupplemented?: boolean }).jurisdictionSupplemented && (
        <p
          role="status"
          data-testid="jurisdiction-supplemented"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          Không đủ tiêu chuẩn riêng của {(currentTest as { jurisdiction?: string }).jurisdiction ?? "bang này"} cho lớp này,
          nên một phần câu hỏi lấy từ bộ tiêu chuẩn chung / bang khác. Not enough{" "}
          {(currentTest as { jurisdiction?: string }).jurisdiction ?? "state"}-specific standards for this grade, so some
          questions come from the common or other states&apos; standards.
        </p>
      )}
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm text-zinc-500">
            Grade {currentTest.grade} diagnostic
            {(currentTest as { jurisdiction?: string }).jurisdiction
              ? ` · ${(currentTest as { jurisdiction?: string }).jurisdiction}`
              : ""}
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">
            Question {index + 1} of {currentTest.questions.length}
          </h1>
        </div>
        <span className="text-sm font-medium text-indigo-600">{progress}%</span>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-zinc-200">
        <div
          className="h-full rounded-full bg-indigo-600 transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <p className="text-lg leading-relaxed text-zinc-900">
          {currentQuestion.question}
        </p>

        <div className="mt-6 space-y-3">
          {currentQuestion.type === "multiple_choice" &&
          currentQuestion.options?.length ? (
            currentQuestion.options.map((opt) => {
              const selected = answers[currentQuestion.id] === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={Boolean(graded)}
                  onClick={() => setAnswer(opt)}
                  className={`block w-full rounded-xl border px-4 py-3 text-left text-sm transition ${
                    selected
                      ? "border-indigo-600 bg-indigo-50 text-indigo-900"
                      : "border-zinc-200 hover:border-indigo-300"
                  }`}
                >
                  {opt}
                </button>
              );
            })
          ) : (
            <input
              disabled={Boolean(graded)}
              value={answers[currentQuestion.id] ?? ""}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Type your answer"
              className="w-full rounded-xl border border-zinc-300 px-4 py-3 text-sm outline-none ring-indigo-500 focus:ring-2"
            />
          )}
        </div>
      </div>

      {qbankOn && answers[currentQuestion.id] && currentTest.answerKey && !(currentTest as { demo?: boolean }).demo && (
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            data-testid="report-question"
            className="min-h-11 rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
            onClick={() => {
              setReportNote(null);
              setReportOpen((v) => !v);
            }}
          >
            Báo lỗi câu hỏi
          </button>
          {reportOpen && (
            <>
              <select
                aria-label="Lý do báo lỗi"
                data-testid="report-reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-800"
              >
                <option value="wrong_answer">Sai đáp án</option>
                <option value="unclear">Đề không rõ</option>
                <option value="typo">Lỗi chính tả</option>
                <option value="too_easy">Quá dễ</option>
                <option value="too_hard">Quá khó</option>
                <option value="other">Lý do khác</option>
              </select>
              <button
                type="button"
                data-testid="report-submit"
                className="min-h-11 rounded-xl bg-zinc-800 px-4 py-2 text-sm font-medium text-white"
                onClick={() => {
                  void (async () => {
                    setReportNote(null);
                    const learnerId =
                      (currentTest as { learnerId?: string }).learnerId ||
                      sessionStorage.getItem("learnerId") ||
                      undefined;
                    const learnerToken = sessionStorage.getItem("learnerToken") || undefined;
                    const res = await fetch("/api/question/report", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        answerKey: currentTest.answerKey,
                        questionId: currentQuestion.id,
                        reason: reportReason,
                        learnerId,
                        learnerToken,
                        sessionId: graded?.sessionId,
                      }),
                    });
                    setReportOpen(false);
                    setReportNote(res.ok ? "Đã ghi nhận." : "Câu này không lưu báo lỗi được.");
                  })();
                }}
              >
                Gửi
              </button>
            </>
          )}
        </div>
      )}
      {reportNote && <p className="text-sm text-zinc-600">{reportNote}</p>}

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={index === 0 || submitting || Boolean(graded)}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          className="rounded-xl border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-40"
        >
          Back
        </button>
        <button
          type="button"
          disabled={submitting || !answers[currentQuestion.id]}
          onClick={next}
          className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {submitting
            ? "Scoring…"
            : graded
              ? "Thử lại lộ trình · Retry roadmap"
              : index === currentTest.questions.length - 1
                ? "Submit"
                : "Next"}
        </button>
      </div>

      {graded && (
        <p
          role="status"
          data-testid="graded-retry-note"
          className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Bài đã được chấm và lưu. Bấm nút để chỉ thử lại bước tạo lộ trình, bài không bị chấm lại.
          Your answers are graded and saved; the button only retries the roadmap.
        </p>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </main>
  );
}

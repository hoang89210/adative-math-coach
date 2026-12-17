"use client";

import { useEffect, useState } from "react";
import { gradeScaffoldAnswer, orderSteps, type StepAttempt } from "@/lib/scaffolding";
import {
  useTimeIdentity,
  useTimeLoggingEnabled,
  useTimeOnTask,
} from "@/lib/use-time-on-task";
import type { ScaffoldStep } from "@/lib/types/quiz";

export function ScaffoldWalk({
  componentId,
  steps,
  demo,
  solution,
  stepKey,
}: {
  componentId: string;
  steps: ScaffoldStep[];
  demo?: boolean;
  solution?: string;
  /** Server-sealed answer keys (M4). Without it (demo sample data) grading is local. */
  stepKey?: string;
}) {
  const [ordered, setOrdered] = useState(steps);
  const [index, setIndex] = useState(0);
  const step = ordered[index];

  useEffect(() => {
    if (demo) return;
    const learnerId = sessionStorage.getItem("learnerId");
    const learnerToken = sessionStorage.getItem("learnerToken");
    if (!learnerId || !learnerToken) return;
    void fetch("/api/scaffolding/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "history", learnerId, learnerToken, componentId }),
    })
      .then((res) => res.json())
      .then((json) => {
        const attempts = Array.isArray(json.attempts) ? (json.attempts as StepAttempt[]) : [];
        setOrdered(orderSteps(steps, attempts));
      })
      .catch(() => {});
  }, [componentId, demo, steps]);

  if (!step) return null;

  return (
    <StepCard
      // A new step remounts the card: countdown, hint, answer and message start fresh.
      key={step.stepId}
      step={step}
      position={index + 1}
      total={ordered.length}
      componentId={componentId}
      demo={demo}
      solution={solution}
      stepKey={stepKey}
      onCorrect={() => {
        if (index < ordered.length - 1) setIndex((n) => n + 1);
      }}
    />
  );
}

function StepCard({
  step,
  position,
  total,
  componentId,
  demo,
  solution,
  stepKey,
  onCorrect,
}: {
  step: ScaffoldStep;
  position: number;
  total: number;
  componentId: string;
  demo?: boolean;
  solution?: string;
  stepKey?: string;
  onCorrect: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [left, setLeft] = useState(step.delaySeconds ?? 45);
  const [hintOpen, setHintOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [usedHint, setUsedHint] = useState(false);
  const timeEnabled = useTimeLoggingEnabled();
  const timeIdentity = useTimeIdentity();
  const time = useTimeOnTask({
    surface: "scaffold",
    itemKey: `${componentId}:${step.stepId}`,
    lcId: componentId,
    itemNo: position,
    ...timeIdentity,
    enabled: timeEnabled && !demo,
  });

  useEffect(() => {
    if (hintOpen || left <= 0) return;
    const timer = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left, hintOpen]);

  async function record(result: "correct" | "wrong") {
    time.markOutcome(result, usedHint);
    // history is graded on the server from the sealed key; without one
    // (demo / sample data) nothing is saved
    if (demo || !stepKey) return;
    const learnerId = sessionStorage.getItem("learnerId");
    const learnerToken = sessionStorage.getItem("learnerToken");
    if (!learnerId || !learnerToken) return;
    await fetch("/api/scaffolding/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        learnerId,
        learnerToken,
        componentId,
        stepId: step.stepId,
        stepKey,
        answer,
        usedHint,
      }),
    }).catch(() => {});
  }

  async function check() {
    let ok = false;
    if (stepKey) {
      try {
        const res = await fetch("/api/scaffolding/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stepKey, stepId: step.stepId, answer }),
        });
        const json = await res.json();
        if (!res.ok) {
          setMessage(typeof json?.error === "string" ? json.error : "Could not check this step.");
          return;
        }
        ok = Boolean(json.correct);
      } catch {
        setMessage("Could not check this step. Try again.");
        return;
      }
    } else {
      ok = gradeScaffoldAnswer(step.expected, answer, solution);
    }
    setMessage(ok ? "Correct. Next step." : "Not yet. Stay on this step and try again.");
    await record(ok ? "correct" : "wrong");
    if (ok) onCorrect();
  }

  return (
    <section className="mt-4 rounded-xl border border-zinc-200 bg-white p-4" data-testid="scaffold-walk">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Step {position} of {total}
      </p>
      <p className="mt-2 text-sm font-medium text-zinc-900">{step.instruction}</p>
      <input
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        className="mt-3 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
        placeholder="Your answer"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void check()} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">
          Check
        </button>
        <button
          type="button"
          disabled={left > 0}
          onClick={() => {
            setHintOpen(true);
            setUsedHint(true);
          }}
          className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
        >
          {left > 0 ? "Hint in " + left + "s" : "Show hint"}
        </button>
      </div>
      {hintOpen && <p className="mt-3 text-sm text-zinc-700">{step.hint}</p>}
      {message && <p className="mt-2 text-sm text-zinc-700">{message}</p>}
    </section>
  );
}

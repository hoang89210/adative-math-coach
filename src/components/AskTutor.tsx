"use client";

import { useState } from "react";
import { apiErrorMessage, apiFetch } from "@/lib/client-api-key";
import { sheetForTutor } from "@/lib/tutor";
import type { StudySheet } from "@/lib/types/quiz";

export function AskTutor({ sheet, demo }: { sheet: StudySheet; demo?: boolean }) {
  const [question, setQuestion] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function ask() {
    if (demo) {
      setNote("Not available in Demo Mode (needs a live tutor). Không có trong chế độ Demo.");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const res = await apiFetch("/api/tutor/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          sheet: sheetForTutor(sheet),
          learnerId: sessionStorage.getItem("learnerId") || undefined,
          learnerToken: sessionStorage.getItem("learnerToken") || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setNote(apiErrorMessage(json, "Could not ask the tutor."));
        return;
      }
      setNote(
        json.cited
          ? `${json.answer}\n\nFrom the sheet: “${json.citation}”`
          : json.answer,
      );
    } catch {
      setNote("Could not ask the tutor.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-zinc-200 bg-white p-4">
      <p className="text-sm font-semibold text-zinc-900">Ask more</p>
      <p className="mt-1 text-xs text-zinc-500">
        Asks the DeepTutor mentor about this sheet only. It does not replace the steps above.
      </p>
      <textarea
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        rows={2}
        className="mt-2 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
        placeholder="Ask about this study sheet"
      />
      <button
        type="button"
        disabled={busy || !question.trim()}
        onClick={() => void ask()}
        className="mt-2 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
      >
        {busy ? "Asking…" : "Ask more"}
      </button>
      {note && <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700">{note}</p>}
    </div>
  );
}

const STEPS = [
  { id: "start", label: "Start" },
  { id: "check", label: "Check" },
  { id: "plan", label: "Plan" },
  { id: "progress", label: "Progress" },
] as const;

export type FlowStep = (typeof STEPS)[number]["id"];

export function FlowStepper({ step }: { step: FlowStep }) {
  const current = STEPS.findIndex((s) => s.id === step);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs font-medium">
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.id} className="flex items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-1 ${
                active
                  ? "bg-indigo-600 text-white"
                  : done
                    ? "bg-indigo-50 text-indigo-800"
                    : "bg-zinc-100 text-zinc-500"
              }`}
            >
              {i + 1}. {s.label}
            </span>
            {i < STEPS.length - 1 && (
              <span className="text-zinc-300" aria-hidden>
                →
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

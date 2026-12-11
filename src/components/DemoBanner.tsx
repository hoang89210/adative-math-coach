import { DEMO_BANNER } from "@/lib/demo";

export function DemoBanner({ note }: { note?: string }) {
  return (
    <p
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
      data-testid="demo-banner"
    >
      {DEMO_BANNER}
      {note ? ` ${note}` : ""}
    </p>
  );
}

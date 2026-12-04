"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  DEMO_BANNER_TEXT,
  isDemoSearch,
  setDemoActive,
} from "@/lib/demo";
import { useDemoMode } from "@/lib/use-demo";

/**
 * Mounted once in the root layout. `?demo=1` on any page switches Demo Mode
 * on for this browser tab (sessionStorage); the banner stays visible until
 * "Exit demo". Demo data and flow live in src/lib/demo.ts.
 */
export function DemoBanner() {
  const demo = useDemoMode();
  const router = useRouter();

  useEffect(() => {
    if (isDemoSearch(window.location.search)) setDemoActive(true);
  }, []);

  if (!demo) return null;

  function exit() {
    for (const k of ["diagnosticTest", "resultsPayload"]) {
      try {
        sessionStorage.removeItem(k);
      } catch {
        // ignore
      }
    }
    setDemoActive(false);
    router.push("/");
  }

  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-400 px-4 py-2 text-sm font-semibold text-amber-950 shadow"
    >
      <span>{DEMO_BANNER_TEXT}</span>
      <button
        type="button"
        onClick={exit}
        className="rounded-md bg-amber-950 px-2.5 py-1 text-xs font-semibold text-amber-50"
      >
        Exit demo
      </button>
    </div>
  );
}

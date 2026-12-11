"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { DemoBanner } from "@/components/DemoBanner";

const subscribeNone = () => () => {};

/** Demo is active when this tab started a demo (sessionStorage) or the URL asks for it (?demo=1). */
function demoActive() {
  try {
    if (sessionStorage.getItem("demoMode") === "1") return true;
  } catch {
    // storage blocked
  }
  return new URLSearchParams(window.location.search).get("demo") === "1";
}

/**
 * B-1: the layout used to render <DemoBanner /> on every page, including a real diagnostic.
 * Show it only while demo mode is active. Pages that render their own banner (/, /test, /results)
 * are skipped so the banner is not shown twice.
 */
export function DemoBannerGate() {
  const pathname = usePathname();
  const active = useSyncExternalStore(subscribeNone, demoActive, () => false);
  if (!active || pathname === "/" || pathname === "/test" || pathname === "/results") return null;
  return (
    <div className="px-4 pt-4">
      <DemoBanner />
    </div>
  );
}

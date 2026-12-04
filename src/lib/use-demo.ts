"use client";

import { useSyncExternalStore } from "react";
import { isDemoActive, subscribeDemo } from "./demo";

/** True while Demo Mode is on (sessionStorage flag); false during SSR. */
export function useDemoMode(): boolean {
  return useSyncExternalStore(subscribeDemo, isDemoActive, () => false);
}

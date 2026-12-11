/** sessionStorage flag set while a demo run is in progress (B-1 banner gate reads it). */
export const DEMO_FLAG_KEY = "demoMode";

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

export function subscribeDemoFlag(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function readDemoFlag(): boolean {
  try {
    return sessionStorage.getItem(DEMO_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDemoFlag() {
  try {
    sessionStorage.setItem(DEMO_FLAG_KEY, "1");
  } catch {
    // storage blocked
  }
  notify();
}

export function clearDemoFlag() {
  try {
    sessionStorage.removeItem(DEMO_FLAG_KEY);
  } catch {
    // storage blocked
  }
  notify();
}

/**
 * B-1r: should a visit to the home page leave demo mode? Yes when the URL does not ask for the
 * demo (?demo=1) — e.g. "Start another diagnostic" or the logo after a finished demo.
 */
export function shouldLeaveDemo(search: string): boolean {
  return new URLSearchParams(search).get("demo") !== "1";
}

/** sessionStorage keys that can hold demo data. */
export const DEMO_DATA_KEYS = ["diagnosticTest", "resultsPayload"] as const;

function isDemoPayload(raw: string | null): boolean {
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { demo?: boolean }).demo === true;
  } catch {
    return false;
  }
}

/**
 * B-2: central "leave demo" reset. Clears the demo flag and every stored demo payload
 * (diagnosticTest / resultsPayload written by the demo), so a later real diagnostic, /results
 * or /progress never sees demo data. Real (non-demo) payloads and the learner sign-in are kept.
 * Returns the keys that were removed.
 */
export function exitDemo(): string[] {
  const removed: string[] = [];
  clearDemoFlag();
  for (const key of DEMO_DATA_KEYS) {
    try {
      if (isDemoPayload(sessionStorage.getItem(key))) {
        sessionStorage.removeItem(key);
        removed.push(key);
      }
    } catch {
      // storage blocked
    }
  }
  return removed;
}

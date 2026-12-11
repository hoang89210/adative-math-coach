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

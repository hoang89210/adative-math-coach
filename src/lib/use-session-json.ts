import { useMemo, useSyncExternalStore } from "react";

const subscribeNone = () => () => {};

/**
 * Reads a JSON value from sessionStorage without a hydration mismatch.
 * Server render and the hydration pass see {hydrated:false, value:null}; the real
 * value appears right after hydration. `missing` is true only once we KNOW (on the
 * client) that nothing is stored — safe to redirect on.
 */
export function useSessionJson<T>(key: string): { value: T | null; missing: boolean } {
  const hydrated = useSyncExternalStore(subscribeNone, () => true, () => false);
  const raw = useSyncExternalStore(
    subscribeNone,
    () => {
      try {
        return sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  const value = useMemo(() => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }, [raw]);
  return { value, missing: hydrated && value === null };
}

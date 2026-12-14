"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { TimeOutcome, TimeSurface } from "./time-events";
import { useSessionValue } from "./use-session-value";

/**
 * T1 client hook. Accumulates active time in refs (never setState inside an
 * effect), flushes via navigator.sendBeacon, and is idempotent by client id.
 * It sends no answer text and is a no-op unless `enabled` (from /api/config)
 * is true. Failures are swallowed; the answering flow never depends on it.
 */

type Auth = {
  learnerId?: string | null;
  learnerToken?: string | null;
  sessionId?: string | null;
};

type Queued = { auth: Auth; event: Record<string, unknown> };

const subscribeNone = () => () => {};

const MAX_BATCH = 20;
const IDLE_AFTER_MS = 60_000;
const HEARTBEAT_MS = 5_000;

let queue: Queued[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!queue.length) return;
  const batch = queue;
  queue = [];
  const groups = new Map<string, Queued[]>();
  for (const item of batch) {
    const a = item.auth;
    const key = `${a.learnerId || ""}|${a.sessionId || ""}`;
    const g = groups.get(key) ?? [];
    g.push(item);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const payload = {
      ...g[0].auth,
      events: g.map((x) => x.event),
    };
    const body = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const sent =
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon("/api/time/log", body);
    if (!sent && typeof fetch === "function") {
      void fetch("/api/time/log", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  }
}

function enqueue(item: Queued) {
  queue.push(item);
  if (queue.length >= MAX_BATCH) {
    flush();
  } else if (!flushTimer) {
    flushTimer = setTimeout(flush, HEARTBEAT_MS);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flush);
}

type Segment = {
  clientEventId: string;
  startedAt: number;
  lastTick: number;
  lastInteractionAt: number;
  hiddenStart: number;
  activeMs: number;
  idleMs: number;
  hiddenMs: number;
  interactions: number;
  outcome: TimeOutcome;
  usedHint: boolean;
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// --- config + identity helpers --------------------------------------------

let configEnabled = false;
let configLoaded = false;
const configListeners = new Set<() => void>();

const subscribeConfig = (cb: () => void) => {
  configListeners.add(cb);
  return () => {
    configListeners.delete(cb);
  };
};

/** Enables the hook only when the server flag is on. No setState in an effect. */
export function useTimeLoggingEnabled(): boolean {
  return useSyncExternalStore(
    subscribeConfig,
    () => configEnabled,
    () => false,
  );
}

if (typeof window !== "undefined" && !configLoaded) {
  configLoaded = true;
  void fetch("/api/config")
    .then((r) => r.json())
    .then((j: { timeLogging?: boolean }) => {
      configEnabled = Boolean(j.timeLogging);
      configListeners.forEach((cb) => cb());
    })
    .catch(() => {});
}

/** Anonymous sessions still contribute population data; signed-in learners get pace. */
export function useTimeIdentity(): Auth {
  const learnerId = useSessionValue("learnerId");
  const learnerToken = useSessionValue("learnerToken");
  const sessionId = useSyncExternalStore(
    subscribeNone,
    () => {
      try {
        let id = window.sessionStorage.getItem("amcTimeSession");
        if (!id) {
          id = newId();
          window.sessionStorage.setItem("amcTimeSession", id);
        }
        return id;
      } catch {
        return "00000000-0000-4000-8000-000000000000";
      }
    },
    () => null,
  );
  return { learnerId, learnerToken, sessionId };
}

export type TimeTrackOptions = Auth & {
  surface: TimeSurface;
  itemKey: string;
  lcId?: string | null;
  itemNo?: number | null;
  enabled: boolean;
};

export function useTimeOnTask(options: TimeTrackOptions) {
  const optsRef = useRef(options);
  const segmentRef = useRef<Segment | null>(null);
  const finishRef = useRef<(outcome?: TimeOutcome, usedHint?: boolean) => void>(() => {});

  function finish(outcome?: TimeOutcome, usedHint?: boolean) {
    const s = segmentRef.current;
    if (!s) return;
    const o = optsRef.current;
    const now = Date.now();
    if (s.hiddenStart) {
      s.hiddenMs += now - s.hiddenStart;
      s.hiddenStart = 0;
    } else if (!document.hidden) {
      const delta = Math.max(0, now - s.lastTick);
      if (now - s.lastInteractionAt >= IDLE_AFTER_MS) s.idleMs += delta;
      else s.activeMs += delta;
    }
    s.lastTick = now;
    const wallMs = Math.max(0, now - s.startedAt);
    enqueue({
      auth: {
        learnerId: o.learnerId,
        learnerToken: o.learnerToken,
        sessionId: o.sessionId,
      },
      event: {
        clientEventId: s.clientEventId,
        surface: o.surface,
        lcId: o.lcId ?? null,
        itemNo: o.itemNo ?? null,
        activeMs: Math.min(s.activeMs, wallMs),
        wallMs,
        idleMs: Math.min(s.idleMs, wallMs),
        hiddenMs: Math.min(s.hiddenMs, wallMs),
        interactions: s.interactions,
        outcome: outcome ?? s.outcome,
        usedHint: usedHint ?? s.usedHint,
      },
    });
    segmentRef.current = null;
  }

  // Refs are synced in effects (React lint forbids ref writes during render).
  useEffect(() => {
    optsRef.current = options;
  });
  useEffect(() => {
    finishRef.current = finish;
  });

  const enabled = options.enabled;

  useEffect(() => {
    if (!enabled) return;

    const heartbeat = () => {
      const s = segmentRef.current;
      if (!s) return;
      const now = Date.now();
      if (s.hiddenStart || document.hidden) {
        s.lastTick = now;
        return;
      }
      const delta = Math.max(0, now - s.lastTick);
      if (now - s.lastInteractionAt >= IDLE_AFTER_MS) s.idleMs += delta;
      else s.activeMs += delta;
      s.lastTick = now;
    };
    const onVisibility = () => {
      const s = segmentRef.current;
      if (!s) return;
      heartbeat();
      if (document.hidden) s.hiddenStart = Date.now();
      else {
        s.hiddenStart = 0;
        s.lastInteractionAt = Date.now();
      }
    };
    const onActivity = () => {
      const s = segmentRef.current;
      if (!s) return;
      const now = Date.now();
      if (now - s.lastInteractionAt >= IDLE_AFTER_MS) {
        s.idleMs += now - s.lastInteractionAt;
      }
      s.lastInteractionAt = now;
      s.interactions += 1;
    };
    const onBlur = () => {
      const s = segmentRef.current;
      if (s && !s.hiddenStart) s.hiddenStart = Date.now();
    };
    const onFocus = () => {
      const s = segmentRef.current;
      if (s) {
        if (s.hiddenStart) s.hiddenMs += Date.now() - s.hiddenStart;
        s.hiddenStart = 0;
        s.lastTick = Date.now();
        s.lastInteractionAt = Date.now();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pointerdown", onActivity);
    window.addEventListener("keydown", onActivity);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    const interval = setInterval(heartbeat, HEARTBEAT_MS);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    // Finish the previous item (if any) before starting a new one.
    finishRef.current();
    const now = Date.now();
    segmentRef.current = {
      clientEventId: newId(),
      startedAt: now,
      lastTick: now,
      lastInteractionAt: now,
      hiddenStart: document.hidden ? now : 0,
      activeMs: 0,
      idleMs: 0,
      hiddenMs: 0,
      interactions: 0,
      outcome: "viewed",
      usedHint: false,
    };
    return () => {
      finishRef.current();
    };
    // itemKey identifies the question/step currently on screen.
  }, [options.itemKey, enabled]);

  /** One timed segment can cover a batch of questions graded together. */
  function recordBatch(
    items: Array<{ outcome: TimeOutcome; lcId?: string | null; itemNo?: number | null }>,
  ) {
    const s = segmentRef.current;
    if (!s || !items.length) return;
    const o = optsRef.current;
    const wallMs = Math.max(0, Date.now() - s.startedAt);
    finish(items[0].outcome);
    for (let i = 1; i < items.length; i++) {
      enqueue({
        auth: {
          learnerId: o.learnerId,
          learnerToken: o.learnerToken,
          sessionId: o.sessionId,
        },
        event: {
          clientEventId: newId(),
          surface: o.surface,
          lcId: items[i].lcId ?? o.lcId ?? null,
          itemNo: items[i].itemNo ?? null,
          activeMs: Math.min(s.activeMs, wallMs),
          wallMs,
          idleMs: Math.min(s.idleMs, wallMs),
          hiddenMs: Math.min(s.hiddenMs, wallMs),
          interactions: s.interactions,
          outcome: items[i].outcome,
          usedHint: false,
        },
      });
    }
  }

  return {
    markOutcome: (outcome: TimeOutcome, usedHint = false) => finish(outcome, usedHint),
    recordBatch,
  };
}

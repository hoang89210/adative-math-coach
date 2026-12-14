/**
 * T1 time-logging contract. Pure helpers shared by the API route, the store
 * and the unit tests. No content of an answer, no IP and no user-agent is
 * ever part of an event.
 */

export const TIME_SURFACES = [
  "diagnostic",
  "practice",
  "scaffold",
  "study_sheet",
  "tutor",
] as const;
export type TimeSurface = (typeof TIME_SURFACES)[number];

export const TIME_OUTCOMES = [
  "correct",
  "wrong",
  "skipped",
  "abandoned",
  "viewed",
] as const;
export type TimeOutcome = (typeof TIME_OUTCOMES)[number];

/** 30 minutes, the server-side ceiling for a single item. */
export const MAX_ITEM_MS = 30 * 60 * 1000;
export const MAX_EVENTS_PER_BATCH = 20;
export const MAX_LOG_BODY_BYTES = 8 * 1024;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export const ITEM_REF_RE = UUID_RE;

export function isTimeLoggingEnabled(): boolean {
  const raw = process.env.TIME_LOGGING?.trim().toLowerCase();
  // Default off. Only an explicit "on" (or "1"/"true") enables logging.
  return raw === "on" || raw === "1" || raw === "true";
}

export type TimeEvent = {
  clientEventId: string;
  surface: TimeSurface;
  lcId: string | null;
  itemRef: string | null;
  itemNo: number | null;
  activeMs: number;
  wallMs: number;
  idleMs: number;
  hiddenMs: number;
  interactions: number;
  outcome: TimeOutcome;
  usedHint: boolean;
};

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_ITEM_MS, Math.round(n)));
}

/**
 * Validate identity fields (reject) and clamp all timing numbers (accept).
 * Returns null for anything that must not be written. The caller never sees
 * the raw payload again.
 */
export function clampTimeEvent(raw: unknown): TimeEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isValidId(r.clientEventId)) return null;
  if (typeof r.surface !== "string" || !TIME_SURFACES.includes(r.surface as TimeSurface)) {
    return null;
  }
  if (typeof r.outcome !== "string" || !TIME_OUTCOMES.includes(r.outcome as TimeOutcome)) {
    return null;
  }

  const lcId =
    typeof r.lcId === "string" && r.lcId.trim() ? r.lcId.trim().slice(0, 120) : null;
  const itemRef = isValidId(r.itemRef) ? r.itemRef.trim().toLowerCase() : null;
  const rawNo = Number(r.itemNo);
  const itemNo =
    Number.isInteger(rawNo) && rawNo >= 1 && rawNo <= 1000 ? rawNo : null;

  const wallMs = num(r.wallMs);
  const activeMs = Math.min(num(r.activeMs), wallMs);
  const idleMs = Math.min(num(r.idleMs), wallMs);
  const hiddenMs = Math.min(num(r.hiddenMs), wallMs);
  const interactions = Math.max(0, Math.min(10_000, Math.round(num(r.interactions))));

  return {
    clientEventId: r.clientEventId.trim().toLowerCase(),
    surface: r.surface as TimeSurface,
    lcId,
    itemRef,
    itemNo,
    activeMs,
    wallMs,
    idleMs,
    hiddenMs,
    interactions,
    outcome: r.outcome as TimeOutcome,
    usedHint: Boolean(r.usedHint),
  };
}

/** Only these outcomes contribute to pace. Abandoned / viewed are noise. */
export function isPaceOutcome(outcome: TimeOutcome): boolean {
  return outcome === "correct" || outcome === "wrong" || outcome === "skipped";
}

/** A wrong answer given in under 2 seconds is a guess, not a pace sample. */
export function isPaceSample(event: TimeEvent): boolean {
  return (
    isPaceOutcome(event.outcome) &&
    event.activeMs >= 2_000 &&
    event.wallMs <= MAX_ITEM_MS &&
    Boolean(event.lcId)
  );
}

/**
 * F1: today's practice pack. Pure. No I/O, no LLM.
 * At most 3 items, about 10–15 minutes. A goal-path skill is boosted, not a
 * replacement for the due queue.
 */

export const TODAY_PLAN_LIMIT = 3;
export const RESTART_AFTER_DAYS = 14;
const MINUTES_PER_ITEM = 4;

export type TodayKind = "foundation" | "due" | "review" | "goal";

export type TodayCandidate = {
  lcId: string;
  state: string;
  due: boolean;
  score: number;
};

export type TodayItem = {
  lcId: string;
  kind: TodayKind;
  reason: string;
  estMinutes: number;
  needsRefresh: boolean;
};

export type TodayPlan = {
  items: TodayItem[];
  restart: boolean;
  emptyNote: string | null;
};

function latestPractice(times: Record<string, string> | undefined): number | null {
  let latest = 0;
  for (const iso of Object.values(times ?? {})) {
    const t = Date.parse(iso);
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  return latest || null;
}

export function buildTodayPlan(input: {
  candidates: TodayCandidate[];
  foundationLcId?: string | null;
  goalLcIds?: string[];
  recordedLcIds?: string[];
  lastPracticedAt?: Record<string, string>;
  now?: Date;
}): TodayPlan {
  const now = input.now ?? new Date();
  const goal = new Set(input.goalLcIds ?? []);
  const recorded = new Set(input.recordedLcIds ?? []);
  const latest = latestPractice(input.lastPracticedAt);
  const restart = latest !== null && now.getTime() - latest > RESTART_AFTER_DAYS * 86_400_000;

  const items: TodayItem[] = [];
  const used = new Set<string>();
  const push = (lcId: string, kind: TodayKind, reason: string) => {
    if (!lcId || used.has(lcId) || items.length >= TODAY_PLAN_LIMIT) return;
    used.add(lcId);
    items.push({
      lcId,
      kind,
      reason: restart ? `Khởi động lại. ${reason}` : reason,
      estMinutes: MINUTES_PER_ITEM,
      needsRefresh: recorded.has(lcId),
    });
  };

  if (input.foundationLcId) {
    push(input.foundationLcId, "foundation", "Ôn nền tảng còn lỗ hổng trước khi luyện tiếp.");
  }

  const ranked = [...input.candidates].sort((a, b) => {
    const bonus = (c: TodayCandidate) => (goal.has(c.lcId) ? 2 : 0) + (restart && c.state === "mastered" ? 1 : 0);
    return bonus(b) - bonus(a) || b.score - a.score || a.lcId.localeCompare(b.lcId);
  });

  for (const c of ranked) {
    if (items.length >= TODAY_PLAN_LIMIT) break;
    if (c.due || goal.has(c.lcId)) {
      push(
        c.lcId,
        goal.has(c.lcId) ? "goal" : c.state === "mastered" ? "review" : "due",
        goal.has(c.lcId) ? "Nằm trên đường tới mục tiêu." : "Đến hạn ôn.",
      );
    }
  }
  if (items.length < TODAY_PLAN_LIMIT) {
    const review = ranked.find((c) => c.state === "mastered" && !used.has(c.lcId));
    if (review) push(review.lcId, "review", "Ôn lại kỹ năng đã thành thạo.");
  }

  return {
    items,
    restart,
    emptyNote: items.length ? null : "Hôm nay không có gì đến hạn.",
  };
}

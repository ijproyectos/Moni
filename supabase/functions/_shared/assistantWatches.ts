// Assistant standing tasks ("encargos"): the closed set of kinds, their thresholds and the level rule, shared by the assistant
// tools (insights-chat) and the scheduled evaluator (evaluate-watches). Pure, web-standard only (Vitest runs it from Node).
//
// The database is the source of truth for the cap and the params shape (supabase/migrations/20270111000000_assistant_watches.sql);
// levelFor() mirrors private.assistant_watch_level there, which is used only for the baseline when a watch is created.

export const WATCH_KINDS = ['trip_budget', 'category_month_limit', 'goal_reached'] as const
export type WatchKind = (typeof WATCH_KINDS)[number]

/** Mirror of public.assistant_watch_limit() (ACTIVE watches per person). Only used to word messages. */
export const WATCH_LIMIT = 10

/** Notified thresholds per kind, ascending. 100 means OVER the amount (spent > amount), except for a goal (reserved >= target). */
export const WATCH_THRESHOLDS: Readonly<Record<WatchKind, readonly number[]>> = {
  trip_budget: [50, 80, 100],
  category_month_limit: [80, 100],
  goal_reached: [100],
}

export function isWatchKind(value: unknown): value is WatchKind {
  return typeof value === 'string' && (WATCH_KINDS as readonly string[]).includes(value)
}

/** Highest threshold reached (0 = none). Same semantics as get_budget_status: 80 = spent >= 80%, 100 = spent > amount. */
export function levelFor(kind: WatchKind, spent: number, amount: number): number {
  if (!Number.isFinite(spent) || !Number.isFinite(amount) || amount <= 0) return 0
  if (kind === 'goal_reached') return spent >= amount ? 100 : 0
  if (spent > amount) return 100
  let level = 0
  for (const t of WATCH_THRESHOLDS[kind]) {
    if (t < 100 && spent * 100 >= amount * t) level = t
  }
  return level
}

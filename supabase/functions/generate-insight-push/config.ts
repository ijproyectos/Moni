// Tunables for generate-insight-push: relevance threshold, dedup window, frequency caps and quiet hours.
//
// NOT added to `_shared/finConfig.ts` on purpose, even though that file already exists: finConfig.ts's own
// module header scopes it explicitly to "economic parameters" (interest/inflation references for Fase 2's
// debt-strategy module) and is being actively edited by a different, concurrently-running agent while this
// file is written. The numbers below are product/behavioral tuning (how aggressively to push, not an
// economic rate), so they do not really belong in that file's documented scope anyway — and keeping them
// local avoids a real risk of two agents clobbering the same file at the same time. If a maintainer later
// wants a single config surface, these constants can be merged into finConfig.ts in a follow-up change.
//
// Every number here is a judgment call (see the report that shipped alongside this file) and should be
// revisited once generate-insight-push has run against real users for a while.

export interface InsightPushConfig {
  /** A candidate must score at least this many "pesos-equivalent" points (see `scoreCandidate` in lib.ts) to
   *  be sent at all. Below this, Moni says nothing rather than send a mediocre push — "mejor 1 push excelente
   *  que 3 mediocres" is the explicit product goal for this feature. */
  minValueThresholdPesos: number
  /** How a candidate's 0-100 `severityScore` is folded into its score, in pesos-equivalent units per point
   *  (e.g. a payday "risk" severity of 100 contributes `100 * severityPesosPerPoint`). This blends a pure-money
   *  signal (estimated monthly saving) with a non-money urgency signal (how bad / how far from normal) onto one
   *  comparable scale. The value below is a starting guess, not a calibrated figure. */
  severityPesosPerPoint: number
  /** A sent insight is not repeated (same `insight_kind` + `dedup_key`) within this many days. */
  dedupWindowDays: number
  /** At most this many generate-insight-push pushes per calendar day, independent of the other cron pushes
   *  (nightly reminder, Plus expiry, weekly digest, debt reminders) which have their own separate limits. */
  maxPerDay: number
  /** At most this many generate-insight-push pushes per rolling 7-day window. */
  maxPerWeek: number
  /** No push is sent while the Argentina local hour is in `[quietHoursStartHour, quietHoursEndHour)`, wrapping
   *  past midnight (e.g. 22 -> 9 means "from 22:00 tonight to 09:00 tomorrow"). */
  quietHoursStartHour: number
  quietHoursEndHour: number
  /** The weekly value-summary push ("Esta semana Moni te ayudó a..."ahorrar/evitar $X") is skipped below this
   *  estimated pesos amount — a near-zero number reads as noise, not a useful summary. */
  weeklySummaryMinValuePesos: number
  /** Safety cap on how many eligible users a single run processes, so one slow or huge run cannot block the
   *  next scheduled invocation indefinitely (same spirit as push-send's PLUS_EXPIRY_MAX_PER_RUN). */
  maxUsersPerRun: number
}

export const insightPushConfig: InsightPushConfig = {
  minValueThresholdPesos: 5_000,
  severityPesosPerPoint: 500,
  dedupWindowDays: 7,
  maxPerDay: 1,
  maxPerWeek: 3,
  quietHoursStartHour: 22,
  quietHoursEndHour: 9,
  weeklySummaryMinValuePesos: 3_000,
  maxUsersPerRun: 3_000,
}

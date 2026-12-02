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

// ---------------------------------------------------------------------------------------------------------
// Personalized wording (personalize.ts). CODE decides whether to notify, which insight and every number; the model
// only writes the wording, and any text that fails a check is replaced by the fixed template. Every value below is
// an initial guess to calibrate once the feature has run for a while.

export interface PersonalizationConfig {
  /** Code-side master flag. The owner-facing switch is the admin_settings row named by `killSwitchKey`; BOTH must
   *  be on for the model to be called. */
  enabled: boolean
  /** admin_settings.key flipped by the owner without redeploying. A missing row, a read error or `enabled = false`
   *  all mean "off" (fail closed: this feature costs money and sends text the owner has not reviewed). */
  killSwitchKey: string
  /** Same default as insights-chat / refresh-subscription-prices; INSIGHT_PUSH_MODEL may override it (validated). */
  defaultModel: string
  /** max_tokens per call. claude-haiku-5-5 thinks adaptively and thinking tokens count against max_tokens, so this
   *  leaves room for thinking plus a ~100 token JSON answer. */
  maxOutputTokens: number
  /** output_config.effort: wording one short message does not need deep reasoning. */
  effort: 'low' | 'medium' | 'high'
  /** Per model call timeout. */
  callTimeoutMs: number
  /** Total model time per run (summed over calls). Once spent, every remaining push goes out as its template, so a
   *  slow model can never delay or drop a push. */
  runBudgetMs: number
  /** A call is not started with less than this much budget left. */
  minCallBudgetMs: number
  /** Notes passed to the model per push (newest first, goals and preferences before concerns and context). */
  maxMemories: number
  /** Onboarding goals and active savings goals passed to the model. */
  maxOnboardingGoals: number
  maxSavingsGoals: number
  /** Verbatim-overlap rule: a run of this many consecutive words of the output that also appears, in the same
   *  order, in any note rejects the text. */
  overlapMinWords: number
  /** Notes with fewer words than this are not checked by the overlap rule (too short to be "quoted"). */
  overlapMinMemoryWords: number
  /** Caps for text that goes into the prompt. */
  maxFirstNameChars: number
  maxMemoryChars: number
  maxLabelChars: number
}

export const personalizationConfig: PersonalizationConfig = {
  enabled: true,
  killSwitchKey: 'insight_push_personalization_enabled',
  defaultModel: 'claude-haiku-5-5',
  maxOutputTokens: 2_048,
  effort: 'low',
  callTimeoutMs: 8_000,
  runBudgetMs: 25_000,
  minCallBudgetMs: 1_000,
  maxMemories: 12,
  maxOnboardingGoals: 3,
  maxSavingsGoals: 2,
  overlapMinWords: 4,
  overlapMinMemoryWords: 3,
  maxFirstNameChars: 20,
  maxMemoryChars: 200,
  maxLabelChars: 40,
}

/** Mirrors push-send/lib.ts TITLE_MAX / BODY_MAX (push-send truncates anything longer). lib.test.ts asserts they stay equal. */
export const PUSH_TITLE_MAX_CHARS = 80
export const PUSH_BODY_MAX_CHARS = 240

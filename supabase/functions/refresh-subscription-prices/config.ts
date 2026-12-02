// Tunables for refresh-subscription-prices. Every number here is an initial value to calibrate once the job has run
// for a few months (see the run log in public.subscription_price_runs / subscription_price_checks), not a
// measured figure. Nothing below is hardcoded in lib.ts.

export interface PriceRefreshConfig {
  /**
   * Safety brake, in percent. A new price that differs from the stored one by MORE than this (increase or decrease,
   * measured against the stored price) is not applied: it is stored as a held proposal for the admin. A change of
   * exactly this value is still applied. INITIAL VALUE (60): Argentine streaming prices can legitimately jump a
   * lot between two checks 15 days apart in a high-inflation month, but not by 2x; calibrate from the run log.
   */
  holdThresholdPct: number
  /**
   * A source that was unreadable (page, extraction or validation failed for every plan) for this many runs in a
   * row is reported as needing attention (run response + admin page). INITIAL VALUE: 3 runs, about 45 days.
   * The admin page flags a source from UNREADABLE_ALERT_RUNS in src/features/admin/domain/referencePriceForm.ts,
   * keep both numbers equal.
   */
  unreadableAlertRuns: number
  /** Whole-page fetch timeout (all redirect hops together). */
  fetchTimeoutMs: number
  /** A response larger than this is refused as unreadable (never truncated: a price could be past the cut). */
  maxResponseBytes: number
  /** Redirect hops followed per page; each hop is re-checked (https, public host, same registrable domain). */
  maxRedirects: number
  /** The page text sent to the model is cut to this many characters. */
  maxPageTextChars: number
  /** Per model call timeout. */
  modelCallTimeoutMs: number
  /**
   * max_tokens per model call. claude-haiku-5-5 thinks adaptively and thinking tokens count against max_tokens, so
   * the budget leaves room for thinking plus a small JSON answer (same reasoning as insights-chat's LIMITS).
   */
  maxOutputTokens: number
  /** output_config.effort: reading a price table does not need deep reasoning. */
  effort: 'low' | 'medium' | 'high'
  /** Total time budget for one run; sources not started before it ends are skipped and logged. */
  totalBudgetMs: number
}

export const priceRefreshConfig: PriceRefreshConfig = {
  holdThresholdPct: 60,
  unreadableAlertRuns: 3,
  fetchTimeoutMs: 12_000,
  maxResponseBytes: 2_000_000,
  maxRedirects: 3,
  maxPageTextChars: 30_000,
  modelCallTimeoutMs: 40_000,
  maxOutputTokens: 4_096,
  effort: 'low',
  totalBudgetMs: 110_000,
}

/** Same default as insights-chat; PRICE_REFRESH_MODEL may override it (validated in lib.ts). */
export const DEFAULT_MODEL = 'claude-haiku-5-5'

/**
 * Plans to look for per service, using the names of src/features/subscriptions/domain/catalog.ts (a test keeps the
 * two in sync). Plans of rows already stored for the service are added at run time. To automate another service:
 * add a source in the admin page, and add its plans here (or seed its price rows first).
 */
export const SERVICE_PLANS: Readonly<Record<string, readonly string[]>> = {
  netflix: ['Básico', 'Estándar', 'Premium'],
  spotify: ['Individual', 'Duo', 'Familiar', 'Estudiantes'],
}

export const SERVICE_NAMES: Readonly<Record<string, string>> = {
  netflix: 'Netflix',
  spotify: 'Spotify',
}

// Pure logic for the dollar card rate (dolarapi.com), shared by the Edge Function refresh-dollar-card-rate.
// Web-standard APIs only (no Deno imports), so Vitest runs the tests from the Node project.
// Mirrors parseDollarCardRate in src/features/subscriptions/api/dollarCardRate.ts: keep both in sync.

export const DOLLAR_CARD_URL = 'https://dolarapi.com/v1/dolares/tarjeta'
export const RATE_TIMEOUT_MS = 6_000

/** Sanity bounds for ARS per USD: anything outside is treated as a bad response, not a rate. */
export const MIN_RATE = 1
export const MAX_RATE = 100_000

export interface DollarCardRate {
  /** ARS per USD, what a person pays ("venta"). Taxes are NOT included (dolarapi publishes the base quote). */
  sell: number
  /** ISO timestamp of the quote, as published by the API. */
  updatedAt: string
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Validates the API payload; returns null when anything is off. */
export function parseDollarCardRate(payload: unknown): DollarCardRate | null {
  if (typeof payload !== 'object' || payload === null) return null
  const { moneda, casa, venta, fechaActualizacion } = payload as Record<string, unknown>
  if (moneda !== 'USD' || casa !== 'tarjeta') return null
  if (typeof venta !== 'number' || !Number.isFinite(venta)) return null
  if (venta < MIN_RATE || venta > MAX_RATE) return null
  if (typeof fechaActualizacion !== 'string' || !ISO_DATE_TIME.test(fechaActualizacion)) return null
  if (Number.isNaN(Date.parse(fechaActualizacion))) return null
  return { sell: venta, updatedAt: fechaActualizacion }
}

/** The Argentina calendar day (YYYY-MM-DD) of an instant: the day a rate belongs to. */
export function argentinaDay(nowMs: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs))
}

/** The body of a call: exactly `{ "job": "refresh_dollar_rate" }`. */
export function parseRateJob(input: unknown): { ok: true } | { ok: false; reason: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, reason: 'invalid_body' }
  }
  const raw = input as Record<string, unknown>
  if (raw.job !== 'refresh_dollar_rate') return { ok: false, reason: 'invalid_job' }
  if (Object.keys(raw).some((key) => key !== 'job')) return { ok: false, reason: 'invalid_body' }
  return { ok: true }
}

export interface RateRefreshDeps {
  nowMs: () => number
  /** True when the day already has a stored rate (null: could not tell). */
  hasRateFor: (day: string) => Promise<boolean | null>
  fetchImpl: typeof fetch
  /** Stores the rate; returns 'inserted' | 'unchanged', or null on failure. */
  storeRate: (day: string, rate: number) => Promise<'inserted' | 'unchanged' | null>
}

export type RateRefreshResult =
  | { status: 'skipped'; day: string }
  | { status: 'stored' | 'unchanged'; day: string; rate: number }
  | { status: 'error'; day: string; reason: 'fetch_failed' | 'invalid_payload' | 'store_failed' }

/** Fetches, validates and stores today's rate, unless the day already has one. Never throws. */
export async function runRateRefresh(deps: RateRefreshDeps): Promise<RateRefreshResult> {
  const day = argentinaDay(deps.nowMs())
  if ((await deps.hasRateFor(day)) === true) return { status: 'skipped', day }

  let payload: unknown
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), RATE_TIMEOUT_MS)
  try {
    const response = await deps.fetchImpl(DOLLAR_CARD_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return { status: 'error', day, reason: 'fetch_failed' }
    payload = await response.json()
  } catch {
    return { status: 'error', day, reason: 'fetch_failed' }
  } finally {
    clearTimeout(timer)
  }

  const rate = parseDollarCardRate(payload)
  if (!rate) return { status: 'error', day, reason: 'invalid_payload' }
  const stored = await deps.storeRate(day, rate.sell)
  if (stored === null) return { status: 'error', day, reason: 'store_failed' }
  return { status: stored === 'inserted' ? 'stored' : 'unchanged', day, rate: rate.sell }
}

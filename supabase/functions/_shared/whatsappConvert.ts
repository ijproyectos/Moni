// Server-side rates for a currency conversion asked over WhatsApp (and by the in-app assistant tool). Never throws,
// never writes: it only reads the live dólar tarjeta (dolarapi), the reference rates (open.er-api.com) and, when the
// live tarjeta fails, the latest stored row of public.fx_rates_daily. Web-standard APIs only (testable from Vitest).

import type { CardRate, ReferenceRates } from './currencyConvert.ts'
import type { FxRates } from './currencyConvertReply.ts'
import { argentinaDay, DOLLAR_CARD_URL, parseDollarCardRate } from './dollarCardRate.ts'

export const REFERENCE_RATES_URL = 'https://open.er-api.com/v6/latest/ARS'
export const FX_TIMEOUT_MS = 3_000
export const REFERENCE_CACHE_MS = 10 * 60 * 1000
export const CARD_PAIR = 'USD_ARS_CARD'

/** What the core asks for: rates for one conversion. Injected so tests (and a transport) can replace it. */
export interface FxProvider {
  getRates: () => Promise<FxRates>
}

/** The slice of the Supabase service client this module uses (structural, so tests need no client). */
export interface FxRateTable {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        order: (column: string, options: { ascending: boolean }) => {
          limit: (count: number) => PromiseLike<{ data: unknown; error: unknown }>
        }
      }
    }
  }
}

export interface FxDeps {
  fetchImpl?: typeof fetch
  nowMs?: () => number
  /** Service-role client, for the stored dólar tarjeta fallback. Without it there is no fallback. */
  admin?: FxRateTable
  timeoutMs?: number
  /** Reuse the reference rates for REFERENCE_CACHE_MS (module-level). Off in tests. */
  cacheReference?: boolean
}

let referenceCache: { at: number; value: ReferenceRates } | null = null

/** Test helper. */
export function resetReferenceCache(): void {
  referenceCache = null
}

async function fetchJson(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Validates the open.er-api.com payload: rates must be an object of positive finite numbers. */
export function parseReferenceRates(payload: unknown): ReferenceRates | null {
  if (typeof payload !== 'object' || payload === null) return null
  const { result, rates, time_last_update_utc: updated } = payload as Record<string, unknown>
  if (result !== undefined && result !== 'success') return null
  if (typeof rates !== 'object' || rates === null || Array.isArray(rates)) return null
  const clean: Record<string, number> = {}
  for (const [code, value] of Object.entries(rates)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) clean[code.toUpperCase()] = value
  }
  if (Object.keys(clean).length === 0) return null
  const parsed = typeof updated === 'string' ? Date.parse(updated) : Number.NaN
  return Number.isNaN(parsed) ? { rates: clean } : { rates: clean, updatedAt: new Date(parsed).toISOString() }
}

async function fetchReference(deps: Required<Pick<FxDeps, 'fetchImpl' | 'nowMs' | 'timeoutMs'>> & FxDeps): Promise<ReferenceRates | null> {
  const now = deps.nowMs()
  if (deps.cacheReference && referenceCache && now - referenceCache.at < REFERENCE_CACHE_MS) return referenceCache.value
  const value = parseReferenceRates(await fetchJson(deps.fetchImpl, REFERENCE_RATES_URL, deps.timeoutMs))
  if (value && deps.cacheReference) referenceCache = { at: now, value }
  return value
}

async function fetchCardLive(fetchImpl: typeof fetch, timeoutMs: number): Promise<CardRate | null> {
  const parsed = parseDollarCardRate(await fetchJson(fetchImpl, DOLLAR_CARD_URL, timeoutMs))
  return parsed ? { sell: parsed.sell, updatedAt: parsed.updatedAt } : null
}

/** Latest stored dólar tarjeta; `asOfDay` is only set when it is older than today (Argentina). */
async function readCardFromTable(admin: FxRateTable, nowMs: number): Promise<(CardRate & { asOfDay?: string }) | null> {
  try {
    const { data, error } = await admin
      .from('fx_rates_daily')
      .select('day, rate')
      .eq('pair', CARD_PAIR)
      .order('day', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const row = data[0] as { day?: unknown; rate?: unknown }
    const sell = Number(row.rate)
    if (typeof row.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) return null
    if (!Number.isFinite(sell) || sell <= 0) return null
    return row.day < argentinaDay(nowMs) ? { sell, asOfDay: row.day } : { sell }
  } catch {
    return null
  }
}

/** Fetches both rates in parallel (3 s each). Every failure degrades to null for that rate; it never throws. */
export async function getConversionRates(deps: FxDeps = {}): Promise<FxRates> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const nowMs = deps.nowMs ?? Date.now
  const timeoutMs = deps.timeoutMs ?? FX_TIMEOUT_MS
  const [reference, card] = await Promise.all([
    fetchReference({ ...deps, fetchImpl, nowMs, timeoutMs }).catch(() => null),
    fetchCardLive(fetchImpl, timeoutMs).then(
      async (live) => live ?? (deps.admin ? await readCardFromTable(deps.admin, nowMs()) : null),
      () => null,
    ),
  ])
  return { reference, card }
}

/** The provider the webhooks use by default: live fetch with the service client as fallback and a short cache. */
export function createFxProvider(admin: FxRateTable | undefined): FxProvider {
  return { getRates: () => getConversionRates({ admin, cacheReference: true }) }
}

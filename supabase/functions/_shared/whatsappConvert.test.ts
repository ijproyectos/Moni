import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createFxProvider,
  getConversionRates,
  parseReferenceRates,
  REFERENCE_RATES_URL,
  resetReferenceCache,
  type FxRateTable,
} from './whatsappConvert.ts'
import { DOLLAR_CARD_URL } from './dollarCardRate.ts'

const NOW = Date.parse('2026-12-23T18:00:00Z') // 23/12 in Buenos Aires
const cardPayload = { moneda: 'USD', casa: 'tarjeta', compra: 1400, venta: 1500, fechaActualizacion: '2026-12-23T14:30:00.000Z' }
const referencePayload = {
  result: 'success',
  time_last_update_utc: 'Wed, 23 Dec 2026 00:00:01 +0000',
  rates: { ARS: 1, USD: 0.001, BRL: 0.005 },
}

const json = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) })

function routedFetch(routes: Record<string, () => unknown>) {
  return vi.fn(async (url: string | URL | Request) => {
    const handler = routes[String(url)]
    if (!handler) throw new Error('unexpected url')
    return handler()
  }) as unknown as typeof fetch
}

function tableWith(rows: unknown, error: unknown = null): FxRateTable & { calls: unknown[][] } {
  const calls: unknown[][] = []
  return {
    calls,
    from: (table) => ({
      select: (columns) => ({
        eq: (column, value) => ({
          order: (orderColumn, options) => ({
            limit: async (count) => {
              calls.push([table, columns, column, value, orderColumn, options, count])
              return { data: rows, error }
            },
          }),
        }),
      }),
    }),
  }
}

afterEach(() => resetReferenceCache())

describe('parseReferenceRates', () => {
  it('keeps only positive finite rates', () => {
    expect(parseReferenceRates({ rates: { USD: 0.001, BAD: 0, NEG: -1, TXT: 'x' } })?.rates).toEqual({ USD: 0.001 })
    expect(parseReferenceRates(referencePayload)?.updatedAt).toBe('2026-12-23T00:00:01.000Z')
  })

  it('rejects anything else', () => {
    expect(parseReferenceRates(null)).toBeNull()
    expect(parseReferenceRates({ rates: [] })).toBeNull()
    expect(parseReferenceRates({ rates: {} })).toBeNull()
    expect(parseReferenceRates({ result: 'error', rates: { USD: 1 } })).toBeNull()
  })
})

describe('getConversionRates', () => {
  it('returns both live rates', async () => {
    const fetchImpl = routedFetch({
      [DOLLAR_CARD_URL]: () => json(cardPayload),
      [REFERENCE_RATES_URL]: () => json(referencePayload),
    })
    const rates = await getConversionRates({ fetchImpl, nowMs: () => NOW })
    expect(rates.card).toEqual({ sell: 1500, updatedAt: '2026-12-23T14:30:00.000Z' })
    expect(rates.reference?.rates.BRL).toBe(0.005)
  })

  it('reads the latest stored tarjeta when the live one fails, flagging an older day', async () => {
    const fetchImpl = routedFetch({
      [DOLLAR_CARD_URL]: () => ({ ok: false, status: 500, json: () => Promise.resolve({}) }),
      [REFERENCE_RATES_URL]: () => json(referencePayload),
    })
    const admin = tableWith([{ day: '2026-12-20', rate: '1480.5' }])
    const rates = await getConversionRates({ fetchImpl, nowMs: () => NOW, admin })
    expect(rates.card).toEqual({ sell: 1480.5, asOfDay: '2026-12-20' })
    expect(admin.calls[0]).toEqual(['fx_rates_daily', 'day, rate', 'pair', 'USD_ARS_CARD', 'day', { ascending: false }, 1])
  })

  it('does not flag a stored rate of today', async () => {
    const fetchImpl = routedFetch({
      [DOLLAR_CARD_URL]: () => json({ nope: true }),
      [REFERENCE_RATES_URL]: () => json(referencePayload),
    })
    const rates = await getConversionRates({ fetchImpl, nowMs: () => NOW, admin: tableWith([{ day: '2026-12-23', rate: '1500' }]) })
    expect(rates.card).toEqual({ sell: 1500 })
  })

  it('both down: nulls, never throws', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    const admin = tableWith(null, { code: 'x' })
    expect(await getConversionRates({ fetchImpl, nowMs: () => NOW, admin })).toEqual({ reference: null, card: null })
    expect(await getConversionRates({ fetchImpl, nowMs: () => NOW })).toEqual({ reference: null, card: null })
  })

  it('reference down: only the tarjeta comes back', async () => {
    const fetchImpl = routedFetch({
      [DOLLAR_CARD_URL]: () => json(cardPayload),
      [REFERENCE_RATES_URL]: () => json({ rates: 'nope' }),
    })
    const rates = await getConversionRates({ fetchImpl, nowMs: () => NOW })
    expect(rates.reference).toBeNull()
    expect(rates.card?.sell).toBe(1500)
  })

  it('a table error or garbage row yields no tarjeta', async () => {
    const fetchImpl = routedFetch({ [DOLLAR_CARD_URL]: () => json(null), [REFERENCE_RATES_URL]: () => json(referencePayload) })
    expect((await getConversionRates({ fetchImpl, nowMs: () => NOW, admin: tableWith([{ day: '2026-12-20', rate: 'abc' }]) })).card).toBeNull()
    expect((await getConversionRates({ fetchImpl, nowMs: () => NOW, admin: tableWith([]) })).card).toBeNull()
  })

  it('aborts a hung request after the timeout', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ) as unknown as typeof fetch
      const pending = getConversionRates({ fetchImpl, nowMs: () => NOW, timeoutMs: 3_000 })
      await vi.advanceTimersByTimeAsync(3_001)
      expect(await pending).toEqual({ reference: null, card: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it('caches the reference rates when asked', async () => {
    const fetchImpl = routedFetch({
      [DOLLAR_CARD_URL]: () => json(cardPayload),
      [REFERENCE_RATES_URL]: () => json(referencePayload),
    })
    await getConversionRates({ fetchImpl, nowMs: () => NOW, cacheReference: true })
    await getConversionRates({ fetchImpl, nowMs: () => NOW + 60_000, cacheReference: true })
    const referenceCalls = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call) => String(call[0]) === REFERENCE_RATES_URL,
    )
    expect(referenceCalls).toHaveLength(1)
  })
})

describe('createFxProvider', () => {
  it('exposes getRates', () => {
    expect(typeof createFxProvider(undefined).getRates).toBe('function')
  })
})

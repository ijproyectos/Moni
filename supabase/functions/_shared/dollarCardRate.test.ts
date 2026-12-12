import { describe, expect, it, vi } from 'vitest'
import { argentinaDay, parseDollarCardRate, parseRateJob, runRateRefresh } from './dollarCardRate.ts'

const good = {
  moneda: 'USD',
  casa: 'tarjeta',
  compra: 1963,
  venta: 2028,
  fechaActualizacion: '2026-10-29T18:00:00.000Z',
}
const okFetch = (body: unknown) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(body) }) as unknown as typeof fetch

describe('parseDollarCardRate (server)', () => {
  it('accepts a valid payload and uses venta', () => {
    expect(parseDollarCardRate(good)).toEqual({ sell: 2028, updatedAt: good.fechaActualizacion })
  })
  it.each([
    ['null', null],
    ['wrong house', { ...good, casa: 'oficial' }],
    ['wrong currency', { ...good, moneda: 'EUR' }],
    ['string rate', { ...good, venta: '2028' }],
    ['zero', { ...good, venta: 0 }],
    ['absurd', { ...good, venta: 1e9 }],
    ['NaN', { ...good, venta: Number.NaN }],
    ['bad date', { ...good, fechaActualizacion: 'ayer' }],
    ['missing date', { ...good, fechaActualizacion: undefined }],
  ])('rejects %s', (_name, payload) => {
    expect(parseDollarCardRate(payload)).toBeNull()
  })
})

describe('argentinaDay', () => {
  it('uses Argentina time, not UTC', () => {
    expect(argentinaDay(Date.parse('2026-12-02T01:30:00Z'))).toBe('2026-12-01')
    expect(argentinaDay(Date.parse('2026-12-02T03:00:00Z'))).toBe('2026-12-02')
  })
})

describe('parseRateJob', () => {
  it('accepts exactly the job', () => {
    expect(parseRateJob({ job: 'refresh_dollar_rate' })).toEqual({ ok: true })
  })
  it.each([[null], [[]], [{ job: 'other' }], [{ job: 'refresh_dollar_rate', extra: 1 }]])('rejects %j', (b) => {
    expect(parseRateJob(b).ok).toBe(false)
  })
})

describe('runRateRefresh', () => {
  const nowMs = () => Date.parse('2026-12-02T12:00:00Z')
  it('skips when the day already has a rate (no fetch)', async () => {
    const fetchImpl = okFetch(good)
    const r = await runRateRefresh({ nowMs, hasRateFor: async () => true, fetchImpl, storeRate: vi.fn() })
    expect(r).toEqual({ status: 'skipped', day: '2026-12-02' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('stores a valid rate under the Argentina day', async () => {
    const storeRate = vi.fn().mockResolvedValue('inserted')
    const r = await runRateRefresh({ nowMs, hasRateFor: async () => false, fetchImpl: okFetch(good), storeRate })
    expect(r).toEqual({ status: 'stored', day: '2026-12-02', rate: 2028 })
    expect(storeRate).toHaveBeenCalledWith('2026-12-02', 2028)
  })
  it('still tries when it cannot tell whether the day has a rate', async () => {
    const storeRate = vi.fn().mockResolvedValue('unchanged')
    const r = await runRateRefresh({ nowMs, hasRateFor: async () => null, fetchImpl: okFetch(good), storeRate })
    expect(r.status).toBe('unchanged')
  })
  it('reports an invalid payload without storing', async () => {
    const storeRate = vi.fn()
    const r = await runRateRefresh({
      nowMs,
      hasRateFor: async () => false,
      fetchImpl: okFetch({ ...good, venta: 0 }),
      storeRate,
    })
    expect(r).toEqual({ status: 'error', day: '2026-12-02', reason: 'invalid_payload' })
    expect(storeRate).not.toHaveBeenCalled()
  })
  it('reports network and HTTP failures', async () => {
    const down = vi.fn().mockRejectedValue(new Error('x')) as unknown as typeof fetch
    const bad = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch
    const store = vi.fn()
    expect((await runRateRefresh({ nowMs, hasRateFor: async () => false, fetchImpl: down, storeRate: store })).status).toBe('error')
    expect((await runRateRefresh({ nowMs, hasRateFor: async () => false, fetchImpl: bad, storeRate: store })).status).toBe('error')
  })
  it('reports a storage failure', async () => {
    const r = await runRateRefresh({
      nowMs,
      hasRateFor: async () => false,
      fetchImpl: okFetch(good),
      storeRate: async () => null,
    })
    expect(r).toEqual({ status: 'error', day: '2026-12-02', reason: 'store_failed' })
  })
})

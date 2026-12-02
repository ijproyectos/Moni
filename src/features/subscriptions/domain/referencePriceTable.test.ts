import { describe, expect, it } from 'vitest'
import {
  hasAnyReferencePrice,
  mayNeedDollarRate,
  parseReferencePriceRows,
  resolveReferencePrice,
  type ReferencePriceRow,
} from './referencePriceTable'

const netflix: ReferencePriceRow = {
  serviceId: 'netflix',
  plan: 'Premium',
  currency: 'ARS',
  monthlyAmount: 18_000,
  yearlyAmount: null,
  sourceUrl: 'https://www.netflix.com/ar/',
  checkedOn: '2026-11-12',
  taxIncluded: null,
}

describe('parseReferencePriceRows', () => {
  it('maps valid rows and drops malformed ones', () => {
    const rows = parseReferencePriceRows([
      {
        service_id: 'netflix',
        plan: 'Premium',
        currency: 'ARS',
        monthly_amount: 18000,
        yearly_amount: null,
        source_url: 'https://www.netflix.com/ar/',
        checked_on: '2026-11-12',
      },
      { service_id: 'x', plan: null, currency: 'EUR', monthly_amount: 1, yearly_amount: null },
      {
        service_id: 'y',
        plan: null,
        currency: 'ARS',
        monthly_amount: null,
        yearly_amount: null,
        source_url: 'https://y.com',
        checked_on: '2026-11-12',
      },
    ])
    expect(rows).toEqual([netflix])
  })
  it('throws when the payload is not a list', () => {
    expect(() => parseReferencePriceRows({})).toThrow()
  })
})

describe('resolveReferencePrice', () => {
  it('uses the table row for the period', () => {
    expect(resolveReferencePrice([netflix], 'netflix', 'Premium', 'monthly')).toEqual({
      currency: 'ARS',
      amount: 18_000,
      sourceUrl: netflix.sourceUrl,
      checkedOn: '2026-11-12',
      taxIncluded: null,
    })
  })
  it('never derives the yearly price from the monthly one', () => {
    expect(resolveReferencePrice([netflix], 'netflix', 'Premium', 'yearly')).toBeUndefined()
  })
  it('does not fall back to the bundled price when the row exists without that period', () => {
    const claude = { ...netflix, serviceId: 'claude', plan: 'Pro', currency: 'USD' as const }
    expect(resolveReferencePrice([claude], 'claude', 'Pro', 'yearly')).toBeUndefined()
  })
  it('falls back to the bundled USD price without a row, or without any table data', () => {
    expect(resolveReferencePrice([netflix], 'claude', 'Pro', 'monthly')).toMatchObject({
      currency: 'USD',
      amount: 20,
    })
    expect(resolveReferencePrice(undefined, 'claude', 'Pro', 'yearly')).toMatchObject({
      currency: 'USD',
      amount: 200,
    })
    expect(resolveReferencePrice(undefined, 'netflix', 'Premium', 'monthly')).toBeUndefined()
  })
  it('matches a service without plans on an empty plan', () => {
    const noPlan = { ...netflix, serviceId: 'prime-video', plan: null }
    expect(resolveReferencePrice([noPlan], 'prime-video', '', 'monthly')?.amount).toBe(18_000)
  })
})

describe('service helpers', () => {
  it('knows when a service has prices and when the dollar rate may be needed', () => {
    expect(hasAnyReferencePrice([netflix], 'netflix')).toBe(true)
    expect(hasAnyReferencePrice(undefined, 'netflix')).toBe(false)
    expect(hasAnyReferencePrice(undefined, 'claude')).toBe(true)
    expect(mayNeedDollarRate([netflix], 'netflix')).toBe(false)
    expect(mayNeedDollarRate([{ ...netflix, currency: 'USD' }], 'netflix')).toBe(true)
    expect(mayNeedDollarRate(undefined, 'claude')).toBe(true)
  })
})

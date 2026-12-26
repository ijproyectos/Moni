import { convertBetween, convertFromArs, convertToArs, quoteArsPerUnit, quoteBetween, toAmountCents } from './currencyConversion'

// Reference rates are units per 1 ARS: 1 USD = 1000 ARS, 1 BRL = 200 ARS (0.2 USD), 1 GBP = 1250 ARS (1.25 USD).
const referenceRates = {
  rates: { ARS: 1, USD: 0.001, BRL: 0.005, GBP: 0.0008 },
  updatedAt: '2026-12-23T00:00:01.000Z',
}
const dollarCardRate = { sell: 1500, updatedAt: '2026-12-23T14:30:00-03:00' }

describe('toAmountCents', () => {
  it('rounds once, without float surprises', () => {
    expect(toAmountCents(1.005)).toBe(101)
    expect(toAmountCents(0.1 + 0.2)).toBe(30)
    expect(toAmountCents(12.5)).toBe(1250)
    expect(toAmountCents(0)).toBe(0)
  })
  it('rejects negative, NaN and infinite amounts', () => {
    expect(toAmountCents(-1)).toBeNull()
    expect(toAmountCents(Number.NaN)).toBeNull()
    expect(toAmountCents(Number.POSITIVE_INFINITY)).toBeNull()
  })
  it('handles tiny numbers printed in exponent form', () => {
    expect(toAmountCents(1e-7)).toBe(0)
  })
})

describe('convertToArs with dólar tarjeta', () => {
  it('USD: amount x dólar tarjeta', () => {
    const result = convertToArs({ amount: 100, currency: 'USD', referenceRates, dollarCardRate })
    expect(result).toMatchObject({ kind: 'ok', method: 'tarjeta', arsPerUnit: 1500, cents: 15_000_000, amount: 150_000 })
    expect(result).toMatchObject({ cardUpdatedAt: '2026-12-23T14:30:00-03:00' })
  })

  it('USD works with the dólar tarjeta alone (no reference rates)', () => {
    const result = convertToArs({ amount: 10, currency: 'USD', referenceRates: null, dollarCardRate })
    expect(result).toMatchObject({ kind: 'ok', method: 'tarjeta', cents: 1_500_000 })
  })

  it('BRL: amount x USD per BRL (0.2) x dólar tarjeta', () => {
    const result = convertToArs({ amount: 50, currency: 'BRL', referenceRates, dollarCardRate })
    expect(result).toMatchObject({ kind: 'ok', method: 'tarjeta', cents: 1_500_000, amount: 15_000 })
    if (result.kind === 'ok') {
      expect(result.usdPerUnit).toBeCloseTo(0.2, 10)
      expect(result.arsPerUnit).toBeCloseTo(300, 8)
      expect(result.referenceUpdatedAt).toBe(referenceRates.updatedAt)
    }
  })

  it('GBP: amount x 1.25 x dólar tarjeta', () => {
    const result = convertToArs({ amount: 10, currency: 'GBP', referenceRates, dollarCardRate })
    expect(result).toMatchObject({ kind: 'ok', method: 'tarjeta', cents: 1_875_000, amount: 18_750 })
  })

  it('is case-insensitive on the currency code', () => {
    expect(convertToArs({ amount: 1, currency: 'usd', referenceRates, dollarCardRate })).toMatchObject({ cents: 150_000 })
  })

  it('rounds to cents at the end', () => {
    // 0.01 USD x 1234.567 = 12.34567 ARS -> 12.35
    const result = convertToArs({ amount: 0.01, currency: 'USD', dollarCardRate: { sell: 1234.567 } })
    expect(result).toMatchObject({ kind: 'ok', cents: 1235, amount: 12.35 })
  })
})

describe('convertToArs fallbacks', () => {
  it('without dólar tarjeta uses the reference ARS rate (USD)', () => {
    const result = convertToArs({ amount: 100, currency: 'USD', referenceRates, dollarCardRate: null })
    expect(result).toMatchObject({ kind: 'ok', method: 'reference', cents: 10_000_000 })
    if (result.kind === 'ok') expect(result.cardUpdatedAt).toBeUndefined()
  })

  it('without dólar tarjeta uses the reference ARS rate (BRL: 1 / 0.005 = 200)', () => {
    const result = convertToArs({ amount: 50, currency: 'BRL', referenceRates, dollarCardRate: undefined })
    expect(result).toMatchObject({ kind: 'ok', method: 'reference', cents: 1_000_000, amount: 10_000 })
  })

  it('ignores an invalid dólar tarjeta', () => {
    for (const sell of [0, -5, Number.NaN]) {
      const result = convertToArs({ amount: 100, currency: 'USD', referenceRates, dollarCardRate: { sell } })
      expect(result).toMatchObject({ method: 'reference' })
    }
  })

  it('uses the reference rate for a currency when the reference has no USD to go through', () => {
    const rates = { rates: { ARS: 1, BRL: 0.005 } }
    expect(convertToArs({ amount: 50, currency: 'BRL', referenceRates: rates, dollarCardRate })).toMatchObject({
      method: 'reference',
      cents: 1_000_000,
    })
  })

  it('is unavailable with no rates at all', () => {
    expect(convertToArs({ amount: 5, currency: 'USD', referenceRates: null, dollarCardRate: null })).toEqual({
      kind: 'unavailable',
      reason: 'no-rates',
    })
    expect(convertToArs({ amount: 5, currency: 'BRL', referenceRates: null, dollarCardRate })).toEqual({
      kind: 'unavailable',
      reason: 'no-rates',
    })
  })

  it('is unavailable for a currency missing from the rates', () => {
    expect(convertToArs({ amount: 5, currency: 'XYZ', referenceRates, dollarCardRate })).toEqual({
      kind: 'unavailable',
      reason: 'unknown-currency',
    })
  })
})

describe('convertToArs edge cases', () => {
  it('ARS to ARS is the same amount, no rates needed', () => {
    expect(convertToArs({ amount: 123.45, currency: 'ARS' })).toMatchObject({
      kind: 'ok',
      method: 'identity',
      arsPerUnit: 1,
      cents: 12_345,
    })
  })

  it('zero converts to zero', () => {
    expect(convertToArs({ amount: 0, currency: 'USD', referenceRates, dollarCardRate })).toMatchObject({ kind: 'ok', cents: 0 })
  })

  it('rejects invalid amounts', () => {
    for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(convertToArs({ amount, currency: 'USD', referenceRates, dollarCardRate })).toEqual({
        kind: 'unavailable',
        reason: 'invalid-amount',
      })
    }
  })
})

describe('convertFromArs', () => {
  it('pesos -> USD at the dólar tarjeta', () => {
    expect(convertFromArs({ arsAmount: 150_000, currency: 'USD', referenceRates, dollarCardRate })).toMatchObject({
      kind: 'ok',
      method: 'tarjeta',
      cents: 10_000,
      amount: 100,
    })
  })

  it('pesos -> BRL is the inverse of BRL -> pesos', () => {
    expect(convertFromArs({ arsAmount: 15_000, currency: 'BRL', referenceRates, dollarCardRate })).toMatchObject({
      method: 'tarjeta',
      cents: 5_000,
    })
  })

  it('pesos -> GBP', () => {
    expect(convertFromArs({ arsAmount: 18_750, currency: 'GBP', referenceRates, dollarCardRate })).toMatchObject({ cents: 1_000 })
  })

  it('falls back to the reference rate', () => {
    expect(convertFromArs({ arsAmount: 10_000, currency: 'BRL', referenceRates, dollarCardRate: null })).toMatchObject({
      method: 'reference',
      cents: 5_000,
    })
  })

  it('rounds to cents at the end', () => {
    // 100 ARS / 1500 = 0.0666... USD -> 0.07
    expect(convertFromArs({ arsAmount: 100, currency: 'USD', dollarCardRate })).toMatchObject({ cents: 7, amount: 0.07 })
  })

  it('handles ARS, invalid and missing rates', () => {
    expect(convertFromArs({ arsAmount: 10, currency: 'ARS' })).toMatchObject({ method: 'identity', cents: 1000 })
    expect(convertFromArs({ arsAmount: -1, currency: 'USD', dollarCardRate })).toEqual({ kind: 'unavailable', reason: 'invalid-amount' })
    expect(convertFromArs({ arsAmount: 10, currency: 'EUR', referenceRates, dollarCardRate })).toEqual({
      kind: 'unavailable',
      reason: 'unknown-currency',
    })
    expect(convertFromArs({ arsAmount: 10, currency: 'EUR' })).toEqual({ kind: 'unavailable', reason: 'no-rates' })
  })
})

describe('quoteArsPerUnit', () => {
  it('exposes the rate without an amount', () => {
    expect(quoteArsPerUnit({ currency: 'USD', dollarCardRate })).toMatchObject({ arsPerUnit: 1500, method: 'tarjeta' })
  })
})

describe('convertBetween', () => {
  // USD 0.001, BRL 0.005 per ARS -> 1 USD = 5 BRL; GBP 0.0008 -> 1 GBP = 1.25 USD = 6.25 BRL.
  const rates = { referenceRates, dollarCardRate }

  it('USD -> BRL uses only the reference rates (no dólar tarjeta)', () => {
    expect(convertBetween({ amount: 100, from: 'USD', to: 'BRL', ...rates })).toMatchObject({
      kind: 'ok',
      method: 'reference',
      unitRate: 5,
      cents: 50_000,
      amount: 500,
      referenceUpdatedAt: referenceRates.updatedAt,
    })
  })

  it('BRL -> USD and BRL -> GBP', () => {
    expect(convertBetween({ amount: 500, from: 'BRL', to: 'USD', ...rates })).toMatchObject({ cents: 10_000, unitRate: 0.2 })
    expect(convertBetween({ amount: 50, from: 'BRL', to: 'GBP', ...rates })).toMatchObject({ method: 'reference', cents: 800 })
  })

  it('works without a dólar tarjeta for pairs without ARS', () => {
    expect(convertBetween({ amount: 10, from: 'USD', to: 'BRL', referenceRates })).toMatchObject({ cents: 5_000 })
  })

  it('ARS -> BRL goes through the dólar tarjeta (division)', () => {
    // 1 BRL = 0.2 USD x 1500 = 300 ARS -> 15000 ARS = 50 BRL
    expect(convertBetween({ amount: 15_000, from: 'ARS', to: 'BRL', ...rates })).toMatchObject({
      method: 'tarjeta',
      cents: 5_000,
    })
    expect(convertBetween({ amount: 15_000, from: 'ARS', to: 'BRL', referenceRates })).toMatchObject({
      method: 'reference',
      cents: 7_500,
    })
  })

  it('X -> ARS is unchanged from convertToArs', () => {
    expect(convertBetween({ amount: 100, from: 'USD', to: 'ARS', ...rates })).toMatchObject({
      method: 'tarjeta',
      unitRate: 1500,
      cents: 15_000_000,
    })
    expect(convertBetween({ amount: 50, from: 'BRL', to: 'ARS', ...rates })).toMatchObject({ cents: 1_500_000 })
  })

  it('same currency is the identity', () => {
    expect(convertBetween({ amount: 12.5, from: 'BRL', to: 'BRL' })).toMatchObject({ method: 'identity', cents: 1250, unitRate: 1 })
  })

  it('reports unknown currencies, missing rates and invalid amounts', () => {
    expect(convertBetween({ amount: 1, from: 'USD', to: 'XXX', ...rates })).toEqual({ kind: 'unavailable', reason: 'unknown-currency' })
    expect(convertBetween({ amount: 1, from: 'XXX', to: 'BRL', ...rates })).toEqual({ kind: 'unavailable', reason: 'unknown-currency' })
    expect(convertBetween({ amount: 1, from: 'USD', to: 'BRL' })).toEqual({ kind: 'unavailable', reason: 'no-rates' })
    expect(convertBetween({ amount: -1, from: 'USD', to: 'BRL', ...rates })).toEqual({ kind: 'unavailable', reason: 'invalid-amount' })
  })
})

describe('quoteBetween', () => {
  it('exposes the unit rate without an amount', () => {
    expect(quoteBetween({ from: 'BRL', to: 'EUR', referenceRates: { rates: { BRL: 0.005, EUR: 0.0009 } } })).toMatchObject({
      method: 'reference',
      unitRate: 0.18,
    })
    expect(quoteBetween({ from: 'ARS', to: 'USD', dollarCardRate })).toMatchObject({ method: 'tarjeta' })
  })
})

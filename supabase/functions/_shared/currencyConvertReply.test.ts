import { describe, expect, it } from 'vitest'
import { parseConversionRequest } from './currencyConvertParse.ts'
import {
  formatArs,
  formatConversionReply,
  REPLY_CONVERT_ASK_AMOUNT,
  REPLY_CONVERT_UNAVAILABLE,
  REPLY_CONVERT_UNKNOWN_CURRENCY,
  type FxRates,
} from './currencyConvertReply.ts'

// 2026-12-23 15:00 in Buenos Aires.
const NOW = Date.parse('2026-12-23T18:00:00Z')
const reference = { rates: { USD: 0.001, BRL: 0.005, GBP: 0.0008 }, updatedAt: '2026-12-23T00:00:01.000Z' }
// 1 USD = 1000 ARS reference; the dólar tarjeta is 1500. BRL: 0.2 USD.
const full: FxRates = { reference, card: { sell: 1500, updatedAt: '2026-12-23T14:30:00-03:00' } }

function reply(text: string, rates: FxRates | null) {
  const parsed = parseConversionRequest(text)
  if (!parsed) throw new Error(`not a conversion: ${text}`)
  return formatConversionReply(parsed, rates, NOW)
}

describe('formatArs', () => {
  it('uses es-AR grouping and keeps cents only when there are some', () => {
    expect(formatArs(150_000_00)).toBe('$150.000')
    expect(formatArs(123_450)).toBe('$1.234,50')
    expect(formatArs(5)).toBe('$0,05')
  })
})

describe('formatConversionReply', () => {
  it('USD at the dólar tarjeta of today', () => {
    expect(reply('cuánto son 20 dólares en pesos', full)).toBe(
      '20 dólares ≈ $30.000 (al dólar tarjeta de hoy: $1.500). Es una estimación, no incluye impuestos.',
    )
  })

  it('singular and plural agree', () => {
    expect(reply('cuánto es 1 dólar en pesos', full)).toContain('1 dólar ≈ $1.500')
    expect(reply('cuánto son 1 real en pesos', full)).toContain('1 real ≈ $300')
  })

  it('USD from an older stored quote says its day', () => {
    const stale: FxRates = { reference: null, card: { sell: 1500, asOfDay: '2026-12-20' } }
    expect(reply('cuánto son 20 dólares en pesos', stale)).toContain('(al dólar tarjeta del 20/12: $1.500)')
  })

  it('other currency through the dólar tarjeta, with the date', () => {
    expect(reply('cuánto son 10 reales en pesos', full)).toBe(
      '10 reales ≈ $3.000 al dólar tarjeta ($1.500 por dólar, 1 real = US$0,20). Es una estimación, no incluye impuestos. Cotización del 23/12.',
    )
  })

  it('falls back to the reference rate and says so', () => {
    const text = reply('cuánto son 10 reales en pesos', { reference, card: null })
    expect(text).toBe(
      '10 reales ≈ $2.000 según la cotización de referencia (no pude traer el dólar tarjeta, por eso puede diferir de lo que te cobre la tarjeta). Es una estimación.',
    )
  })

  it('reverse conversion', () => {
    expect(reply('cuántos reales son 10000 pesos', full)).toBe(
      '$10.000 ≈ 33,33 reales al dólar tarjeta. Es una estimación, no incluye impuestos.',
    )
    expect(reply('cuántos dólares son 1500 pesos', full)).toContain('≈ 1 dólar al dólar tarjeta')
  })

  it('several amounts: one line each and a total', () => {
    expect(reply('cuánto son 10 reales y 20 dólares en pesos', full)).toBe(
      [
        '• 10 reales ≈ $3.000',
        '• 20 dólares ≈ $30.000',
        'Total ≈ $33.000',
        'Al dólar tarjeta ($1.500 por dólar). Es una estimación, no incluye impuestos.',
      ].join('\n'),
    )
  })

  it('several amounts with one unsupported currency: no total', () => {
    const text = reply('cuánto son 10 reales y 5 yenes en pesos', full)
    expect(text).toContain('• 5 yenes: todavía no tengo cotización de yenes')
    expect(text).not.toContain('Total')
  })

  it('says it could not fetch the rate, never a number', () => {
    expect(reply('cuánto son 20 dólares en pesos', null)).toBe(REPLY_CONVERT_UNAVAILABLE)
    expect(reply('cuánto son 20 dólares en pesos', { reference: null, card: null })).toBe(REPLY_CONVERT_UNAVAILABLE)
    // A non-USD currency needs the reference rates even if the tarjeta is up.
    expect(reply('cuánto son 10 reales en pesos', { reference: null, card: { sell: 1500 } })).toBe(REPLY_CONVERT_UNAVAILABLE)
    expect(reply('cuánto son 10 reales y 5 euros en pesos', { reference: null, card: { sell: 1500 } })).toBe(REPLY_CONVERT_UNAVAILABLE)
  })

  it('currency missing from the reference rates', () => {
    expect(reply('cuánto son 100 yenes en pesos', full)).toBe('Todavía no tengo cotización de yenes.')
  })

  it('ask-backs need no rates', () => {
    expect(reply('cuánto son dólares en pesos', null)).toBe(REPLY_CONVERT_ASK_AMOUNT)
    expect(reply('cuánto son 20 coronas en pesos', null)).toBe(REPLY_CONVERT_UNKNOWN_CURRENCY)
  })
})

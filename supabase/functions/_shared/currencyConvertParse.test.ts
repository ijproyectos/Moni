import { describe, expect, it } from 'vitest'
import { isConversionRequest, parseAmountText, parseConversionRequest, parseNumberWord } from './currencyConvertParse.ts'

describe('parseAmountText (es-AR)', () => {
  it.each([
    ['1.500,50', 1500.5],
    ['10,5', 10.5],
    ['10.5', 10.5],
    ['1.500', 1500],
    ['1.500.000', 1_500_000],
    ['1,500.25', 1500.25],
    ['20', 20],
    ['0,5', 0.5],
  ])('%s -> %s', (text, expected) => {
    expect(parseAmountText(text)).toBe(expected)
  })

  it('rejects non numbers', () => {
    expect(parseAmountText('abc')).toBeNull()
    expect(parseAmountText('')).toBeNull()
  })
})

describe('parseNumberWord', () => {
  it('reads the small table', () => {
    expect(parseNumberWord('veinte')).toBe(20)
    expect(parseNumberWord('treinta y cinco')).toBe(35)
    expect(parseNumberWord('cien')).toBe(100)
    expect(parseNumberWord('veinticinco')).toBe(25)
    expect(parseNumberWord('mil quinientos')).toBeNull()
  })
})

describe('parseConversionRequest: to pesos', () => {
  it.each([
    ['voy a gastar 10 reales en una comida, cuántos pesos serían?', [{ amount: 10, currency: 'BRL' }]],
    ['cuánto son 20 dólares en pesos', [{ amount: 20, currency: 'USD' }]],
    ['50 libras a pesos', [{ amount: 50, currency: 'GBP' }]],
    ['a cuánto equivalen 100 euros', [{ amount: 100, currency: 'EUR' }]],
    ['Moni, cuánto son 20 usd?', [{ amount: 20, currency: 'USD' }]],
    ['convertime 30 euros', [{ amount: 30, currency: 'EUR' }]],
    ['5 reales cuánto es en pesos?', [{ amount: 5, currency: 'BRL' }]],
    ['cuánto son 1 real en pesos', [{ amount: 1, currency: 'BRL' }]],
    ['cuánto son veinte dólares en pesos', [{ amount: 20, currency: 'USD' }]],
    ['cuánto son 1.500,50 yenes en pesos', [{ amount: 1500.5, currency: 'JPY' }]],
    ['cuánto son u$s 20 en pesos', [{ amount: 20, currency: 'USD' }]],
    ['cuánto son €15 en pesos', [{ amount: 15, currency: 'EUR' }]],
    ['pasame 40 dólares canadienses a pesos', [{ amount: 40, currency: 'CAD' }]],
    ['cuánto son 10 pesos uruguayos en pesos', [{ amount: 10, currency: 'UYU' }]],
    ['20 francos suizos en pesos', [{ amount: 20, currency: 'CHF' }]],
  ])('%j', (text, items) => {
    expect(parseConversionRequest(text)).toEqual({ kind: 'to-ars', items })
  })

  it('reads several amounts, up to three', () => {
    const parsed = parseConversionRequest('cuánto son 10 reales y 20 dólares y 5 euros y 8 libras en pesos')
    expect(parsed).toEqual({
      kind: 'to-ars',
      items: [
        { amount: 10, currency: 'BRL' },
        { amount: 20, currency: 'USD' },
        { amount: 5, currency: 'EUR' },
      ],
    })
  })

  it('does not read "libras de" or weights as pounds sterling', () => {
    expect(parseConversionRequest('cuánto son 2 libras de azúcar en pesos')).toBeNull()
    expect(parseConversionRequest('cuánto son 3 libras en pesos, pesan 2 kilos')).toBeNull()
    expect(parseConversionRequest('cuánto son 2 libras esterlinas en pesos')).toMatchObject({ kind: 'to-ars' })
  })

  it('treats singular "real" as a currency only right after a digit amount', () => {
    expect(parseConversionRequest('cuánto es un real en pesos')).toEqual({ kind: 'ask-amount' })
  })
})

describe('parseConversionRequest: reverse', () => {
  it.each([
    ['cuántos reales son 10000 pesos', 'BRL', 10000],
    ['cuántos dólares son 150.000 pesos?', 'USD', 150000],
    ['10000 pesos en euros', 'EUR', 10000],
    ['a cuántos dólares equivalen 30000 pesos', 'USD', 30000],
  ])('%j', (text, currency, arsAmount) => {
    expect(parseConversionRequest(text)).toEqual({ kind: 'from-ars', arsAmount, currency })
  })
})

describe('parseConversionRequest: ask-backs and rejections', () => {
  it('asks for the amount when it is missing', () => {
    expect(parseConversionRequest('cuánto son dólares en pesos')).toEqual({ kind: 'ask-amount' })
    expect(parseConversionRequest('cuántos pesos son veintidós mil dólares')).toEqual({ kind: 'ask-amount' })
  })

  it('asks which currency when it is unknown', () => {
    expect(parseConversionRequest('cuánto son 20 coronas en pesos')).toEqual({ kind: 'unknown-currency' })
  })

  it('never converts without a cue', () => {
    for (const text of ['gasté 10 reales en comida', 'pagué 20 dólares', 'netflix 10 dólares', '20 dólares uber']) {
      expect(isConversionRequest(text)).toBe(false)
    }
  })

  it('leaves questions about the person data and recurring items alone', () => {
    for (const text of [
      'cuánto gasté en dólares este mes?',
      'cuántos pesos gasté en dólares el 3 de mayo',
      'cuánto son 500 pesos?',
      'dólar tarjeta hoy?',
      'agregá gasto fijo Netflix 10 dólares todos los meses',
      'suscripción spotify 10 dólares en pesos',
    ]) {
      expect(isConversionRequest(text)).toBe(false)
    }
  })

  it('does not convert an expense verb without a cue, even with pesos around', () => {
    expect(isConversionRequest('gasté 5000 pesos en dólares')).toBe(false)
  })
})

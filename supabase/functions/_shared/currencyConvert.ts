// Keep in sync with src/shared/lib/currencyConversion.ts: Edge Functions can not import from src and the app can
// not import from here, so this is the same code in two copies (parity fixtures in both test files).
// Pure currency conversion to and from pesos (ARS), shared by the WhatsApp converter and the assistant tool.
// No framework, no I/O: callers hand in the rates they already fetched.
//
// Policy (what the owner pays with a card): everything goes through the "dólar tarjeta".
//   USD -> ARS = amount x dólar tarjeta (venta)
//   X   -> ARS = amount x (USD per X from the reference rates) x dólar tarjeta
// Without a dólar tarjeta we fall back to the plain reference ARS rate of that currency (method 'reference').
// Nothing is ever invented: with no usable rate the result is `unavailable`.

/** Reference rates as returned by `fetchExchangeRates`: `rates[X]` is units of X per 1 ARS. */
export interface ReferenceRates {
  rates: Record<string, number>
  updatedAt?: string
}

/** Dólar tarjeta as returned by `fetchDollarCardRate`: ARS per 1 USD ("venta"). */
export interface CardRate {
  sell: number
  updatedAt?: string
}

export type ConversionMethod = 'tarjeta' | 'reference' | 'identity'

export type UnavailableReason = 'invalid-amount' | 'no-rates' | 'unknown-currency'

export interface Unavailable {
  kind: 'unavailable'
  reason: UnavailableReason
}

export interface RateQuote {
  /** ARS per 1 unit of the currency, using `method`. */
  arsPerUnit: number
  method: ConversionMethod
  /** USD per 1 unit of the currency (reference rates). Only set for the tarjeta path of a non-USD currency. */
  usdPerUnit?: number
  /** Timestamp of the dólar tarjeta quote, when it was used. */
  cardUpdatedAt?: string
  /** Timestamp of the reference rates, when they were used. */
  referenceUpdatedAt?: string
}

export interface Converted extends RateQuote {
  kind: 'ok'
  /** Result in the target currency, in integer cents (rounded once, at the end). */
  cents: number
  /** Same value in major units with 2 decimals. */
  amount: number
}

export type Conversion = Converted | Unavailable

interface RateInput {
  currency: string
  referenceRates?: ReferenceRates | null
  dollarCardRate?: CardRate | null
}

const validRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** Major units -> integer cents without the 1.005 * 100 = 100.49999 surprise. Null for non-finite or negative input. */
export function toAmountCents(amount: number): number | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null
  const viaExponent = Math.round(Number(`${amount}e2`))
  return Number.isFinite(viaExponent) ? viaExponent : Math.round(amount * 100)
}

/**
 * ARS per 1 unit of `currency`, or `unavailable`. Picks the dólar tarjeta path when it is available, else the
 * reference rate. USD needs only the dólar tarjeta; any other currency always needs its reference rate.
 */
export function quoteArsPerUnit({ currency, referenceRates, dollarCardRate }: RateInput): RateQuote | Unavailable {
  const code = currency.trim().toUpperCase()
  if (code === 'ARS') return { arsPerUnit: 1, method: 'identity' }

  const rates = referenceRates?.rates
  const card = validRate(dollarCardRate?.sell) ? dollarCardRate : null
  const referenceUpdatedAt = referenceRates?.updatedAt
  const own = rates?.[code]

  if (code === 'USD') {
    if (card) return { arsPerUnit: card.sell, method: 'tarjeta', cardUpdatedAt: card.updatedAt }
    if (validRate(own)) return { arsPerUnit: 1 / own, method: 'reference', referenceUpdatedAt }
    return { kind: 'unavailable', reason: rates ? 'unknown-currency' : 'no-rates' }
  }

  if (!rates) return { kind: 'unavailable', reason: 'no-rates' }
  if (!validRate(own)) return { kind: 'unavailable', reason: 'unknown-currency' }

  const usdRate = rates.USD
  if (card && validRate(usdRate)) {
    const usdPerUnit = usdRate / own
    return {
      arsPerUnit: usdPerUnit * card.sell,
      method: 'tarjeta',
      usdPerUnit,
      cardUpdatedAt: card.updatedAt,
      referenceUpdatedAt,
    }
  }
  return { arsPerUnit: 1 / own, method: 'reference', referenceUpdatedAt }
}

/** `amount` (major units of `currency`) -> pesos. */
export function convertToArs(input: RateInput & { amount: number }): Conversion {
  const cents = toAmountCents(input.amount)
  if (cents === null) return { kind: 'unavailable', reason: 'invalid-amount' }
  const quote = quoteArsPerUnit(input)
  if ('kind' in quote) return quote
  const result = Math.round(cents * quote.arsPerUnit)
  return { kind: 'ok', ...quote, cents: result, amount: result / 100 }
}

/** `arsAmount` (pesos, major units) -> `currency`. The inverse of `convertToArs`, with the same rate. */
export function convertFromArs(input: RateInput & { arsAmount: number }): Conversion {
  const cents = toAmountCents(input.arsAmount)
  if (cents === null) return { kind: 'unavailable', reason: 'invalid-amount' }
  const quote = quoteArsPerUnit(input)
  if ('kind' in quote) return quote
  const result = Math.round(cents / quote.arsPerUnit)
  return { kind: 'ok', ...quote, cents: result, amount: result / 100 }
}

// Pure WhatsApp reply copy for a currency conversion (Spanish, Argentine voseo, es-AR number formatting).
// No I/O: the caller hands in the rates it already fetched. Never invents a number: with no usable rate the reply
// says so.

import {
  convertFromArs,
  convertToArs,
  type CardRate,
  type Conversion,
  type Converted,
  type ReferenceRates,
} from './currencyConvert.ts'
import { type ConversionItem, type ParsedConversion } from './currencyConvertParse.ts'

/** Rates the server could get. `card.asOfDay` (YYYY-MM-DD) is set when the quote comes from the table, not live. */
export interface FxRates {
  reference: ReferenceRates | null
  card: (CardRate & { asOfDay?: string }) | null
}

export const REPLY_CONVERT_ASK_AMOUNT = '¿De cuánto es? Mandame algo como «cuánto son 20 dólares en pesos».'
export const REPLY_CONVERT_UNKNOWN_CURRENCY = 'No reconocí la moneda. Probá con dólares, euros, reales, libras…'
export const REPLY_CONVERT_UNAVAILABLE =
  'No pude traer la cotización ahora, probá de nuevo en un rato. No te quiero dar un número inventado.'

const ESTIMATE_TAX = 'Es una estimación, no incluye impuestos.'
const REFERENCE_NOTE =
  '(no pude traer el dólar tarjeta, por eso puede diferir de lo que te cobre la tarjeta). Es una estimación.'

interface CurrencyName {
  one: string
  many: string
}

const NAMES: Record<string, CurrencyName> = {
  USD: { one: 'dólar', many: 'dólares' },
  EUR: { one: 'euro', many: 'euros' },
  BRL: { one: 'real', many: 'reales' },
  GBP: { one: 'libra', many: 'libras' },
  JPY: { one: 'yen', many: 'yenes' },
  CHF: { one: 'franco suizo', many: 'francos suizos' },
  PEN: { one: 'sol', many: 'soles' },
  UYU: { one: 'peso uruguayo', many: 'pesos uruguayos' },
  CLP: { one: 'peso chileno', many: 'pesos chilenos' },
  MXN: { one: 'peso mexicano', many: 'pesos mexicanos' },
  COP: { one: 'peso colombiano', many: 'pesos colombianos' },
  CAD: { one: 'dólar canadiense', many: 'dólares canadienses' },
  AUD: { one: 'dólar australiano', many: 'dólares australianos' },
}

function currencyName(code: string, amount: number): string {
  const names = NAMES[code]
  if (!names) return code
  return amount === 1 ? names.one : names.many
}

/** Plural name of a currency, for "todavía no tengo cotización de <moneda>". */
export function currencyPluralName(code: string): string {
  return NAMES[code]?.many ?? code
}

/** 1234.5 -> "1.234,5"; whole numbers drop the decimals. At most `maxDecimals`, trailing zeros down to `minDecimals`. */
function formatNumber(value: number, maxDecimals = 2, minDecimals = 0): string {
  const fixed = Math.abs(value).toFixed(maxDecimals)
  const [intPart, fracPart = ''] = fixed.split('.')
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  let frac = fracPart.replace(/0+$/, '')
  while (frac.length < minDecimals) frac += '0'
  const sign = value < 0 ? '-' : ''
  return frac === '' ? `${sign}${grouped}` : `${sign}${grouped},${frac}`
}

/** Pesos from integer cents: "$1.500" or "$1.234,50" (two decimals when there are cents). */
export function formatArs(cents: number): string {
  const pesos = Math.round(cents) / 100
  const [intPart, fracPart = '00'] = pesos.toFixed(2).split('.')
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return fracPart === '00' ? `$${grouped}` : `$${grouped},${fracPart}`
}

/** Foreign amount from integer cents: "33,33" or "50". */
function formatForeign(cents: number): string {
  return formatNumber(cents / 100, 2)
}

/** Argentina calendar day (YYYY-MM-DD) of an instant. */
function dayInArgentina(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}

/** "2026-12-23" -> "23/12". */
function shortDay(day: string): string {
  const [, month, date] = day.split('-')
  return month && date ? `${date}/${month}` : day
}

/** The day a quote belongs to: the table day when stale, else the timestamp's day in Argentina, else unknown. */
function quoteDay(asOfDay: string | undefined, updatedAt: string | undefined): string | null {
  if (asOfDay) return asOfDay
  const ms = updatedAt ? Date.parse(updatedAt) : Number.NaN
  return Number.isNaN(ms) ? null : dayInArgentina(ms)
}

function rateOfDay(conversion: Converted, rates: FxRates): string | null {
  return quoteDay(rates.card?.asOfDay, conversion.cardUpdatedAt ?? conversion.referenceUpdatedAt)
}

function usdPerUnitText(value: number): string {
  return `US$${formatNumber(value, value >= 0.1 ? 2 : 4, 2)}`
}

function singleToArs(item: ConversionItem, result: Converted, rates: FxRates, nowMs: number): string {
  const amountText = formatNumber(item.amount)
  const label = `${amountText} ${currencyName(item.currency, item.amount)}`
  const pesos = formatArs(result.cents)
  if (result.method === 'identity') return `${label} son ${pesos}.`
  if (result.method === 'reference') return `${label} ≈ ${pesos} según la cotización de referencia ${REFERENCE_NOTE}`
  const day = rateOfDay(result, rates)
  const sell = formatArs(Math.round((rates.card?.sell ?? 0) * 100))
  if (item.currency === 'USD') {
    const when = day === null || day === dayInArgentina(nowMs) ? 'de hoy' : `del ${shortDay(day)}`
    return `${label} ≈ ${pesos} (al dólar tarjeta ${when}: ${sell}). ${ESTIMATE_TAX}`
  }
  const perUnit = result.usdPerUnit === undefined ? '' : `, 1 ${currencyName(item.currency, 1)} = ${usdPerUnitText(result.usdPerUnit)}`
  const date = day === null ? '' : ` Cotización del ${shortDay(day)}.`
  return `${label} ≈ ${pesos} al dólar tarjeta (${sell} por dólar${perUnit}). ${ESTIMATE_TAX}${date}`
}

function unavailableText(conversion: Extract<Conversion, { kind: 'unavailable' }>, currency: string): string {
  if (conversion.reason === 'unknown-currency') return `Todavía no tengo cotización de ${currencyPluralName(currency)}.`
  if (conversion.reason === 'invalid-amount') return REPLY_CONVERT_ASK_AMOUNT
  return REPLY_CONVERT_UNAVAILABLE
}

function toArsReply(items: ConversionItem[], rates: FxRates, nowMs: number): string {
  const results = items.map((item) => ({
    item,
    result: convertToArs({
      amount: item.amount,
      currency: item.currency,
      referenceRates: rates.reference,
      dollarCardRate: rates.card,
    }),
  }))

  if (results.length === 1) {
    const { item, result } = results[0]
    return result.kind === 'ok' ? singleToArs(item, result, rates, nowMs) : unavailableText(result, item.currency)
  }

  // A rates outage is one honest message, never a half-filled list.
  const outage = results.find(({ result }) => result.kind === 'unavailable' && result.reason === 'no-rates')
  if (outage) return REPLY_CONVERT_UNAVAILABLE

  const lines = results.map(({ item, result }) => {
    const label = `${formatNumber(item.amount)} ${currencyName(item.currency, item.amount)}`
    return result.kind === 'ok'
      ? `• ${label} ≈ ${formatArs(result.cents)}`
      : `• ${label}: todavía no tengo cotización de ${currencyPluralName(item.currency)}`
  })
  const converted = results.flatMap(({ result }) => (result.kind === 'ok' ? [result] : []))
  const allOk = converted.length === results.length
  if (allOk) lines.push(`Total ≈ ${formatArs(converted.reduce((sum, result) => sum + result.cents, 0))}`)

  const usesReference = converted.some((result) => result.method === 'reference')
  const sell = rates.card ? formatArs(Math.round(rates.card.sell * 100)) : null
  if (usesReference || sell === null) lines.push(`Según la cotización de referencia ${REFERENCE_NOTE}`)
  else lines.push(`Al dólar tarjeta (${sell} por dólar). ${ESTIMATE_TAX}`)
  return lines.join('\n')
}

function fromArsReply(arsAmount: number, currency: string, rates: FxRates): string {
  const result = convertFromArs({
    arsAmount,
    currency,
    referenceRates: rates.reference,
    dollarCardRate: rates.card,
  })
  if (result.kind !== 'ok') return unavailableText(result, currency)
  const pesos = formatArs(Math.round(arsAmount * 100))
  const foreign = `${formatForeign(result.cents)} ${currencyName(currency, result.cents / 100)}`
  if (result.method === 'reference') return `${pesos} ≈ ${foreign} según la cotización de referencia ${REFERENCE_NOTE}`
  return `${pesos} ≈ ${foreign} al dólar tarjeta. ${ESTIMATE_TAX}`
}

/** Reply for a parsed request. Ask-backs need no rates; `rates` null means the fetch failed entirely. */
export function formatConversionReply(parsed: ParsedConversion, rates: FxRates | null, nowMs: number): string {
  if (parsed.kind === 'ask-amount') return REPLY_CONVERT_ASK_AMOUNT
  if (parsed.kind === 'unknown-currency') return REPLY_CONVERT_UNKNOWN_CURRENCY
  if (!rates || (rates.reference === null && rates.card === null)) return REPLY_CONVERT_UNAVAILABLE
  return parsed.kind === 'to-ars'
    ? toArsReply(parsed.items, rates, nowMs)
    : fromArsReply(parsed.arsAmount, parsed.currency, rates)
}

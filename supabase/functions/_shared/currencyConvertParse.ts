// Pure reading of a WhatsApp sentence that asks for a currency conversion ("cuánto son 20 dólares en pesos",
// "cuántos reales son 10000 pesos"). No I/O, no Deno APIs. Deterministic: no model is involved.
//
// A message is a conversion request only when it carries BOTH a foreign amount with a known currency AND an explicit
// conversion cue ("en pesos", "cuántos pesos", "cuánto son", "convertime"...). Amount + currency alone is never a
// conversion: "gasté 10 reales en comida", "netflix 10 dólares" or "compré 50 libras de papas" stay expenses.
//
// The currency table is hardcoded (this module can not import from src/shared/lib/currencies.ts): only aliases that
// are unambiguous in rioplatense Spanish are listed. Plain "pesos" is the ARS target, never a source.

/** Hard cap of amount + currency pairs answered in one message. */
export const MAX_CONVERSION_ITEMS = 3

export interface ConversionItem {
  amount: number
  currency: string
}

export type ParsedConversion =
  /** Foreign amounts to pesos. */
  | { kind: 'to-ars'; items: ConversionItem[] }
  /** Pesos to a foreign currency ("cuántos reales son 10000 pesos"). */
  | { kind: 'from-ars'; arsAmount: number; currency: string }
  | { kind: 'ask-amount' }
  | { kind: 'unknown-currency' }

/** Lowercase and strip diacritics, keeping symbols such as € £ $. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// --- Currency table ---------------------------------------------------------------------------------------------
// Order matters: qualified aliases ("dolares canadienses", "pesos uruguayos") come BEFORE the plain USD one, and
// the alternation takes the first that matches at a position.
interface CurrencyAlias {
  code: string
  /** Regex source, matched on folded text. */
  pattern: string
}

const CURRENCY_ALIASES: CurrencyAlias[] = [
  { code: 'CAD', pattern: 'dolar(?:es)? canadienses?|cad' },
  { code: 'AUD', pattern: 'dolar(?:es)? australianos?|aud' },
  { code: 'UYU', pattern: 'pesos? uruguayos?|uyu' },
  { code: 'CLP', pattern: 'pesos? chilenos?|clp' },
  { code: 'MXN', pattern: 'pesos? mexicanos?|mxn' },
  { code: 'COP', pattern: 'pesos? colombianos?|cop' },
  { code: 'CHF', pattern: 'francos? suizos?|chf' },
  { code: 'GBP', pattern: 'libras? esterlinas?|gbp|£|libras?(?! de(?![a-z]))' },
  { code: 'USD', pattern: 'dolar(?:es)?|usd|u\\$s|us\\$' },
  { code: 'EUR', pattern: 'euros?|eur|€' },
  { code: 'BRL', pattern: 'reales|brl|r\\$|real' },
  { code: 'JPY', pattern: 'yenes|yen|jpy' },
  { code: 'PEN', pattern: 'soles|pen' },
]

const ALIAS_REGEXES = CURRENCY_ALIASES.map((entry) => ({ code: entry.code, re: new RegExp(`^(?:${entry.pattern})$`) }))

/** Currency code for a folded alias ("reales" -> BRL), null when unknown. */
function codeForAlias(alias: string): string | null {
  const text = alias.trim()
  for (const entry of ALIAS_REGEXES) if (entry.re.test(text)) return entry.code
  return null
}

const CURRENCY_ALTERNATION = CURRENCY_ALIASES.map((entry) => entry.pattern).join('|')

// --- Numbers ----------------------------------------------------------------------------------------------------
const UNITS: Record<string, number> = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18,
  diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
}
const TENS = 'treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa'
const SMALL_UNITS = 'uno|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve'
const NUMBER_WORD = `(?:(?:${TENS})(?: y (?:${SMALL_UNITS}))?|${Object.keys(UNITS).join('|')})`
const DIGITS = '\\d+(?:[.,]\\d+)*'

/** "1.500,50" -> 1500.5, "10.5" -> 10.5, "1.500" -> 1500, "1,500.25" -> 1500.25. Null when it is not a number. */
export function parseAmountText(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+(?:[.,]\d+)*$/.test(text)) return null
  const lastDot = text.lastIndexOf('.')
  const lastComma = text.lastIndexOf(',')
  let normalized: string
  if (lastDot >= 0 && lastComma >= 0) {
    // The last separator is the decimal one, the other kind groups thousands.
    const decimal = lastDot > lastComma ? '.' : ','
    const group = decimal === '.' ? ',' : '.'
    normalized = text.split(group).join('').replace(decimal, '.')
  } else if (lastComma >= 0) {
    // es-AR: a comma is the decimal mark; repeated commas can only be thousands.
    normalized = text.split(',').length > 2 ? text.split(',').join('') : text.replace(',', '.')
  } else if (lastDot >= 0) {
    const parts = text.split('.')
    const thousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3)
    normalized = thousands ? parts.join('') : text
  } else {
    normalized = text
  }
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

/** "veinte" -> 20, "treinta y cinco" -> 35. Null when unknown. */
export function parseNumberWord(raw: string): number | null {
  const text = raw.trim()
  const compound = new RegExp(`^(${TENS}) y (${SMALL_UNITS})$`).exec(text)
  if (compound) return UNITS[compound[1]] + UNITS[compound[2]]
  return UNITS[text] ?? null
}

function parseNumberToken(raw: string): number | null {
  return /^\d/.test(raw) ? parseAmountText(raw) : parseNumberWord(raw)
}

// --- Pair detection ---------------------------------------------------------------------------------------------
const NUM = `(?:${DIGITS}|${NUMBER_WORD})`
// "20 dolares", "diez euros", "10 r$" (amount first) and "u$s 20", "€20", "usd 20" (symbol first).
const AMOUNT_FIRST = new RegExp(`(?<![\\p{L}\\d.,])(${NUM})\\s*(${CURRENCY_ALTERNATION})(?![a-z\\d])`, 'gu')
const SYMBOL_FIRST = new RegExp(
  `(?<![\\p{L}\\d])(u\\$s|us\\$|r\\$|€|£|usd|eur|brl|gbp)\\s*(${DIGITS})(?![\\d])`,
  'gu',
)
const WEIGHT_WORDS = /(?<![a-z])(?:kg|kgs|kilo|kilos|gramos?)(?![a-z])/

function collectPairs(folded: string): Array<{ index: number; item: ConversionItem }> {
  const found: Array<{ index: number; item: ConversionItem }> = []
  for (const match of folded.matchAll(AMOUNT_FIRST)) {
    const amountText = match[1]
    const alias = match[2]
    const amount = parseNumberToken(amountText)
    const code = codeForAlias(alias)
    if (amount === null || code === null) continue
    // Singular "real" only counts right after a digit amount ("un real" is too ambiguous).
    if (alias === 'real' && !/^\d/.test(amountText)) continue
    // "2 libras de azucar" / "libras" next to kilos: a weight, not a currency.
    if (code === 'GBP' && /^libras?$/.test(alias) && WEIGHT_WORDS.test(folded)) continue
    found.push({ index: match.index ?? 0, item: { amount, currency: code } })
  }
  for (const match of folded.matchAll(SYMBOL_FIRST)) {
    const code = codeForAlias(match[1])
    const amount = parseAmountText(match[2])
    if (code === null || amount === null) continue
    found.push({ index: match.index ?? 0, item: { amount, currency: code } })
  }
  found.sort((a, b) => a.index - b.index)
  return found
}

// --- Cue --------------------------------------------------------------------------------------------------------
const CUE_TO_PESOS = /(?<![a-z])(?:en|a|hacia) pesos(?! (?:uruguayos?|chilenos?|mexicanos?|colombianos?))/
const CUE_HOW_MUCH_PESOS = /(?<![a-z])cuant[oa]s? pesos/
const CUE_HOW_MUCH_IS =
  /(?<![a-z])(?:a )?cuanto (?:es|son|seria|serian|sale|salen|equivale|equivalen|vale|valen|saldria|saldrian|me sale|me salen)(?![a-z])/
const CUE_WORDS = /(?<![a-z])(?:convert[a-z]*|conversion|conversor|pasame|equivalencia|serian|seran)(?![a-z])/

function hasCue(folded: string): boolean {
  return (
    CUE_TO_PESOS.test(folded) || CUE_HOW_MUCH_PESOS.test(folded) || CUE_HOW_MUCH_IS.test(folded) || CUE_WORDS.test(folded)
  )
}

// A real expense / recurring message, or a request to create something: never a conversion on its own.
const EXPENSE_START = /^(?:ya )?(?:gaste|pague|compre|abone|cobre|me cobraron|me costo|sume|anota|agrega|registr)/
const RECURRING_MARK = /(?<![a-z])(?:agrega[a-z]*|suscripcion(?:es)?|gastos? fijos?|debitos? automaticos?)(?![a-z])/

// --- Reverse direction ("cuantos reales son 10000 pesos", "10000 pesos en dolares") ------------------------------
// "pesos" must be the plain one: "10 pesos uruguayos" is a source currency.
const PLAIN_PESOS = '(?:pesos|ars)(?! (?:uruguayos?|chilenos?|mexicanos?|colombianos?))(?![a-z])'
const REVERSE_ASKING = new RegExp(
  `(?<![a-z])cuant[oa]s? (${CURRENCY_ALTERNATION})(?![a-z]).{0,30}?(${DIGITS})\\s*${PLAIN_PESOS}`,
  'u',
)
const REVERSE_STATING = new RegExp(`(${DIGITS})\\s*${PLAIN_PESOS}\\s+(?:en|a|hacia)\\s+(${CURRENCY_ALTERNATION})(?![a-z])`, 'u')
const REVERSE_DOLLAR_SIGN = new RegExp(`\\$\\s*(${DIGITS})\\s+(?:en|a|hacia)\\s+(${CURRENCY_ALTERNATION})(?![a-z])`, 'u')

function findReverse(folded: string): { arsAmount: number; currency: string } | null {
  const asking = REVERSE_ASKING.exec(folded)
  const stating = REVERSE_STATING.exec(folded)
  const sign = REVERSE_DOLLAR_SIGN.exec(folded)
  const [aliasText, amountText] = asking
    ? [asking[1], asking[2]]
    : stating
      ? [stating[2], stating[1]]
      : sign
        ? [sign[2], sign[1]]
        : [null, null]
  if (aliasText === null || amountText === null) return null
  const currency = codeForAlias(aliasText)
  const arsAmount = parseAmountText(amountText)
  return currency !== null && arsAmount !== null ? { currency, arsAmount } : null
}

// "cuanto son 20 xyz en pesos": an amount, one unknown word, then the pesos cue.
const UNKNOWN_CURRENCY = new RegExp(`(?<![\\p{L}\\d.,])${DIGITS}\\s*([a-z]{3,})\\s+(?:en|a) pesos`, 'u')
const NOT_A_CURRENCY = new Set(['pesos', 'peso', 'ars'])

// Missing amount: a short, digit-free sentence with a currency and a cue ("cuanto son dolares en pesos").
const ANY_CURRENCY_WORD = new RegExp(`(?<![a-z])(?:${CURRENCY_ALTERNATION})(?![a-z])`)
const PAST_OR_DATA_WORDS = /(?<![a-z])(?:gast[a-z]*|pagu[a-z]*|compr[a-z]*|este|mes|semana|ano|hoy|ayer|cotiza[a-z]*|tarjeta)(?![a-z])/
const UNPARSED_NUMBER_WORD = /(?<![a-z])(?:mil|millon|millones|medio|media)(?![a-z])/

/** Folded text without the optional vocative "Moni, ". */
function normalize(text: string): string {
  return foldText(text).replace(/^\s*moni\s*[,:]?\s+/, '').trim()
}

/**
 * Reads the sentence. Null when it is not a conversion request (then the router keeps treating it as an expense or
 * a question). Every non-null result gets an answer: a conversion or an ask-back.
 */
export function parseConversionRequest(text: string): ParsedConversion | null {
  const folded = normalize(text)
  if (folded === '' || RECURRING_MARK.test(folded)) return null
  const cue = hasCue(folded)
  const reverse = findReverse(folded)
  const pairs = collectPairs(folded)

  // The cue is required: amount + currency alone is an expense ("gasté 10 reales en comida").
  if (reverse && pairs.length === 0) {
    const cueOrAsk = cue || REVERSE_ASKING.test(folded) || REVERSE_STATING.test(folded)
    if (!cueOrAsk || (EXPENSE_START.test(folded) && !cue)) return null
    return { kind: 'from-ars', ...reverse }
  }
  if (!cue) return null
  if (pairs.length > 0) {
    return { kind: 'to-ars', items: pairs.slice(0, MAX_CONVERSION_ITEMS).map((pair) => pair.item) }
  }
  const unknown = UNKNOWN_CURRENCY.exec(folded)
  if (unknown && !NOT_A_CURRENCY.has(unknown[1]) && codeForAlias(unknown[1]) === null) return { kind: 'unknown-currency' }
  const words = folded.split(/\s+/).length
  const mentionsCurrency = ANY_CURRENCY_WORD.test(folded)
  if (mentionsCurrency && UNPARSED_NUMBER_WORD.test(folded) && !EXPENSE_START.test(folded)) return { kind: 'ask-amount' }
  if (mentionsCurrency && !/\d/.test(folded) && words <= 7 && !PAST_OR_DATA_WORDS.test(folded)) {
    return { kind: 'ask-amount' }
  }
  return null
}

/** True when the message asks for a currency conversion (see parseConversionRequest). */
export function isConversionRequest(text: string): boolean {
  return parseConversionRequest(text) !== null
}

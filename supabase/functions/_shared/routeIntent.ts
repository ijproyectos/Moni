// Pure rule deciding what a free WhatsApp sentence from a linked number is: a question for the assistant or an
// expense/income to load. Conservative on purpose: anything with an amount that is not a question keeps going to the
// expense path exactly as before ("almuerzo 2500", "uber 8000", "cobré 50000").
//
//   convert    <=  a deterministic currency conversion request (amount + foreign currency + explicit cue, see
//                  currencyConvertParse.ts): answered with no model, no quota, before the '?' shortcut
//   assign     <=  (transport opt-in) "categorizá el gasto de Starbucks como viaje Brasil": re-classify an EXISTING
//                  expense into a trip / group (see assignExpenseParse.ts); never creates a movement
//   assistant  <=  the text is a question ('?', '¿', or it starts with an interrogative / assistant-style opener)
//                  OR it carries nothing that could be an amount (no digit, no number word)
//   expense    <=  everything else
//
// The voice-note transcript uses the same rule. "deshacer" and "vincular" are handled BEFORE this by the core.

import { parseAssignRequest } from './assignExpenseParse.ts'
import { isConversionRequest } from './currencyConvertParse.ts'

export type Intent = 'assistant' | 'expense' | 'recurring' | 'convert' | 'assign'

/** What a recurring-looking sentence asks for: create a fixed expense / subscription, or mark a known one as paid. */
export type RecurringKind = 'create' | 'pay'

/** Lowercase and strip diacritics ("¿Cuánto" -> "¿cuanto"), keeping the inverted marks. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// Openers that make a sentence a question even without '?'. Matched on the folded text, whole word(s) only.
// "que" and "como" are NOT listed unaccented in the raw text check below (see ACCENT_ONLY): they are common
// words ("como 2500 en el resto") and only count with their accent or a '?'.
const OPENERS = [
  'cuanto',
  'cuanta',
  'cuantos',
  'cuantas',
  'cuando',
  'donde',
  'cual',
  'cuales',
  'quien',
  'quienes',
  'por que',
  'puedo',
  'me alcanza',
  'me alcanzaria',
  'debo',
  'tengo',
  'hay',
  'resumen',
  'balance',
  'saldo',
  'gastos de',
  'gastos en',
  'dame',
  'mostrame',
  'decime',
  'contame',
  'explicame',
  'calculame',
]
const OPENER = new RegExp(`^(?:${OPENERS.join('|')})(?![a-z])`)
const ACCENT_ONLY_OPENER = /^(?:qué|cómo)(?![\p{L}])/iu

const HAS_DIGIT = /\d/
// Number words and money slang that can be an amount. "un/una" are left out on purpose ("compré un café").
const AMOUNT_WORDS = [
  'cero', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'veinte', 'veinti[a-z]*', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta',
  'ochenta', 'noventa', 'cien', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
  'seiscientos', 'setecientos', 'ochocientos', 'novecientos', 'mil', 'millon', 'millones', 'luca', 'lucas',
  'palo', 'palos', 'pesos', 'k',
]
const AMOUNT_WORD = new RegExp(`(?<![a-z])(?:${AMOUNT_WORDS.join('|')})(?![a-z])`)

// --- Recurring items (fixed expenses / subscriptions) -------------------------------------------------------------
// Deliberately narrow: an ambiguous sentence stays a plain expense. Matched on the folded text (no accents).
const CREATE_STRONG = /(?<![a-z])(?:gastos? fijos?|suscripcion(?:es)?|debitos? automaticos?)(?![a-z])/
const CREATE_VERB = /^(?:agrega(?:me|r)?|suma(?:me|r)?|crea(?:me|r)?|anota(?:me|r)?|registra(?:me|r)?|nuevo|nueva|da de alta|dame de alta)(?![a-z])/
const FREQUENCY =
  /(?<![a-z])(?:todos los (?:meses|\d{1,2})|cada mes|mensual(?:es|mente)?|anual(?:es|mente)?|bimestral(?:es)?|bimensual(?:es)?|cada (?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)|todos los (?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)|semanal(?:es|mente)?|quincenal(?:es)?|por semana|todas las semanas|cada (?:semana|quince dias|15 dias))(?![a-z\d])/
// "pague la luz", "ya pague edesur", "abone el alquiler" (folded: no accents).
const PAY_START = /^(?:ya )?(?:pague|abone|pagamos|abonamos)(?![a-z])/

/**
 * Pure classification of a recurring-looking sentence. 'create' needs an explicit marker ("gasto fijo", "suscripción",
 * "débito automático", or a creation verb plus a frequency); 'pay' is just "pagué ..." and is only a CANDIDATE: the
 * core confirms it against the person's own fixed expenses and otherwise treats it as the plain expense it probably is.
 * Questions never get here (routeIntent handles them first).
 */
export function classifyRecurring(text: string): RecurringKind | null {
  const folded = fold(text.trim())
  if (folded === '') return null
  const verb = CREATE_VERB.test(folded)
  if (verb && (CREATE_STRONG.test(folded) || FREQUENCY.test(folded))) return 'create'
  if (PAY_START.test(folded)) return 'pay'
  if (CREATE_STRONG.test(folded)) return 'create'
  return null
}

/** Fortnightly / daily frequencies: not supported (weekly, monthly, bimonthly and yearly are). */
const UNSUPPORTED_FREQUENCY =
  /(?<![a-z])(?:quincenal(?:es)?|diari[oa]s?|por dia|todos los dias|cada (?:dia|quince dias|15 dias|dos semanas|2 semanas))(?![a-z])/

export function mentionsUnsupportedFrequency(text: string): boolean {
  return UNSUPPORTED_FREQUENCY.test(fold(text))
}

/** True when the text carries anything that could be an amount (digit, number word or money slang). */
export function mentionsAmount(text: string): boolean {
  const folded = fold(text)
  return HAS_DIGIT.test(folded) || AMOUNT_WORD.test(folded)
}

export interface RouteOptions {
  /** The transport can run the recurring-items flow (Kapso only). Off by default: Meta and Twilio route as before. */
  recurring?: boolean
  /** The transport can run the assign-expense-to-trip/group flow (Kapso only). Off by default. */
  assign?: boolean
}

export function routeIntent(text: string, options: RouteOptions = {}): Intent {
  const trimmed = text.trim()
  if (trimmed === '') return 'expense' // nothing to ask: leave it to the expense path's own "no amount" reply
  if (isConversionRequest(trimmed)) return 'convert'
  if (/[?¿]/.test(trimmed)) return 'assistant'
  if (ACCENT_ONLY_OPENER.test(trimmed)) return 'assistant'
  const folded = fold(trimmed)
  if (OPENER.test(folded)) return 'assistant'
  if (options.recurring && classifyRecurring(trimmed)) return 'recurring'
  if (options.assign && parseAssignRequest(trimmed)) return 'assign'
  if (HAS_DIGIT.test(folded) || AMOUNT_WORD.test(folded)) return 'expense'
  return 'assistant'
}

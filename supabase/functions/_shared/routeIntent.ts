// Pure rule deciding what a free WhatsApp sentence from a linked number is: a question for the assistant or an
// expense/income to load. Conservative on purpose: anything with an amount that is not a question keeps going to the
// expense path exactly as before ("almuerzo 2500", "uber 8000", "cobré 50000").
//
//   assistant  <=  the text is a question ('?', '¿', or it starts with an interrogative / assistant-style opener)
//                  OR it carries nothing that could be an amount (no digit, no number word)
//   expense    <=  everything else
//
// The voice-note transcript uses the same rule. "deshacer" and "vincular" are handled BEFORE this by the core.

export type Intent = 'assistant' | 'expense'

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

export function routeIntent(text: string): Intent {
  const trimmed = text.trim()
  if (trimmed === '') return 'expense' // nothing to ask: leave it to the expense path's own "no amount" reply
  if (/[?¿]/.test(trimmed)) return 'assistant'
  if (ACCENT_ONLY_OPENER.test(trimmed)) return 'assistant'
  const folded = fold(trimmed)
  if (OPENER.test(folded)) return 'assistant'
  if (HAS_DIGIT.test(folded) || AMOUNT_WORD.test(folded)) return 'expense'
  return 'assistant'
}

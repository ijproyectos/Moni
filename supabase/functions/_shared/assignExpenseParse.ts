// Pure parser for "put an ALREADY REGISTERED expense into a trip / group":
//   "moni categorizá el gasto de Starbucks como viaje Brasil"
//   "pasá el gasto de starbucks de $12.000 al grupo Brasil"
//   "categorizá mi último gasto como Brasil"
// Deterministic (no model, no quota). Conservative on purpose: an ambiguous sentence is NOT an assign request and keeps
// going to the usual routes. Web-standard APIs only (Deno + Vitest).

export type AssignTargetKind = 'trip' | 'group' | 'any'

export interface AssignRequest {
  /** Folded (lowercase, no accents) text to look for in the expense note. '' = "the last expense". */
  merchant: string
  /** Amount in cents when the sentence carries one ("de $12.000"), to tell same-merchant expenses apart. */
  amountCents: number | null
  /** Folded destination name. */
  target: string
  /** 'trip' / 'group' when the sentence says it ("viaje Brasil", "grupo Brasil"), else 'any'. */
  targetKind: AssignTargetKind
}

/** Lowercase, no diacritics, collapsed spaces: the shape every name comparison here uses. */
export function foldName(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

const MAX_NAME_CHARS = 60

const VERBS = [
  'categoriza', 'categorizame', 'categorizalo', 'clasifica', 'clasificame', 'clasificalo', 'reclasifica',
  'asigna', 'asignale', 'asignalo', 'pasa', 'pasale', 'pasalo', 'manda', 'mandalo', 'mueve', 'move', 'movelo',
  'mete', 'metelo', 'agrega', 'agregalo', 'anota', 'anotalo', 'ponele', 'ponelo', 'pone', 'cambia', 'cambiale',
  'cambialo', 'imputa', 'imputalo',
]
const VERB = `(?:${VERBS.join('|')})(?![a-z])`
const SEP = '(?:como|al|a|en|para|dentro del|dentro de|adentro del|adentro de)'
const TARGET = `\\s+${SEP}\\s+(?:(?:el|la|mi)\\s+)?(?:(viaje|grupo)\\s+(?:(?:de|del|a|en)\\s+)?)?(.+)$`

// With the word "gasto": the qualifier (viaje / grupo) is optional.
const WITH_GASTO = new RegExp(
  `^${VERB}\\s+(?:(?:el|ese|este|mi|un)\\s+)?(ultimo\\s+)?gasto(?:\\s+(?:(?:de la|de los|del|de|en|con)\\s+)?(.+?))?${TARGET}`,
)
// Without it the qualifier is mandatory ("categorizá starbucks como viaje brasil").
const WITHOUT_GASTO = new RegExp(`^${VERB}\\s+(?:(?:el|ese|este)\\s+)?(.+?)\\s+${SEP}\\s+(?:(?:el|la|mi)\\s+)?(viaje|grupo)\\s+(?:(?:de|del|a|en)\\s+)?(.+)$`)

// Recurring-item vocabulary wins over this flow ("agregá gasto fijo ...").
const RECURRING_WORDS = /(?<![a-z])(?:gastos? fijos?|suscripcion(?:es)?|debitos? automaticos?)(?![a-z])/
const TRAILING_POLITE = /\s*(?:,\s*)?(?:por favor|porfa|gracias|dale)$/
const AMOUNT_TAIL = /^(.*?)(?:\s+(?:de|por))?\s+\$?\s*(\d[\d.,]*)$/

function cleanName(raw: string): string {
  let name = raw.replace(/["'«»“”]/g, ' ')
  for (let i = 0; i < 2; i++) name = name.replace(TRAILING_POLITE, '')
  return name.replace(/\s+/g, ' ').replace(/^[\s.,;:!¡]+|[\s.,;:!¡]+$/g, '')
}

/** "12.000" / "12000" / "1.250,50" -> cents (Argentine format), null when it is not a clean positive number. */
function parseCents(raw: string): number | null {
  const cleaned = raw.replace(/[.,]+$/, '')
  if (!/^\d+(?:\.\d{3})*(?:,\d{1,2})?$|^\d+(?:,\d{1,2})?$/.test(cleaned)) return null
  const value = Number(cleaned.replace(/\./g, '').replace(',', '.'))
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 100)
}

function splitMerchant(raw: string): { merchant: string; amountCents: number | null } {
  const text = cleanName(raw)
  const tail = AMOUNT_TAIL.exec(text)
  if (tail) {
    const cents = parseCents(tail[2] ?? '')
    if (cents !== null) return { merchant: (tail[1] ?? '').trim(), amountCents: cents }
  }
  return { merchant: text, amountCents: null }
}

export function parseAssignRequest(text: string): AssignRequest | null {
  let folded = foldName(text).replace(/[.!¡]+$/g, '').trim()
  folded = folded.replace(/^moni[\s,:]+/, '').replace(/^(?:por favor|porfa)[\s,]+/, '')
  if (folded === '' || RECURRING_WORDS.test(folded)) return null

  let latest = false
  let merchantRaw: string | undefined
  let qualifier: string | undefined
  let targetRaw: string | undefined

  const withGasto = WITH_GASTO.exec(folded)
  if (withGasto) {
    latest = withGasto[1] !== undefined
    merchantRaw = withGasto[2]
    qualifier = withGasto[3]
    targetRaw = withGasto[4]
  } else {
    const without = WITHOUT_GASTO.exec(folded)
    if (!without) return null
    merchantRaw = without[1]
    qualifier = without[2]
    targetRaw = without[3]
  }

  const { merchant, amountCents } = splitMerchant(merchantRaw ?? '')
  if (merchant === '' && !latest && amountCents === null) return null
  const target = cleanName(targetRaw ?? '')
  if (target === '' || target.length > MAX_NAME_CHARS || merchant.length > MAX_NAME_CHARS) return null
  return {
    merchant: latest ? '' : merchant,
    amountCents,
    target,
    targetKind: qualifier === 'viaje' ? 'trip' : qualifier === 'grupo' ? 'group' : 'any',
  }
}

export interface NamedRef {
  id: string
  name: string
}

/**
 * Accent/case-insensitive name match, partial like the app's other matchers: an exact name wins outright; otherwise a
 * name that contains the query (or that the query contains, for names of 3+ letters) matches.
 */
export function matchByName<T extends NamedRef>(items: readonly T[], query: string): T[] {
  const q = foldName(query)
  if (q === '') return []
  const exact = items.filter((item) => foldName(item.name) === q)
  if (exact.length > 0) return exact
  return items.filter((item) => {
    const name = foldName(item.name)
    return name.includes(q) || (name.length >= 3 && q.includes(name))
  })
}

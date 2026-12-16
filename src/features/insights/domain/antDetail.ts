import type { Transaction } from '@/features/transactions/domain/transaction'
import { weekdayIndex, type IsoDate } from '@/shared/lib/month'
import type { Cents } from '@/shared/lib/money'
import { antKey, type AntGroup } from './ants'
import { WEEKDAY_NAMES, busiestWeekdays } from './antsPatterns'

// Detail of one ant type ("Café", "Kiosco"): its purchases, rhythm, cost and rule-based tips. Pure, no network.

export interface AntOccurrence {
  id: string
  date: IsoDate
  amountCents: Cents
  /** What the person wrote (the merchant or note); null when there is none. */
  note: string | null
}

type OccurrenceSource = Pick<
  Transaction,
  'id' | 'kind' | 'status' | 'categoryId' | 'note' | 'amountCents' | 'occurredOn'
>

/**
 * Purchases of one ant group in its month, newest first. Grouped the way the database does it: same category and the
 * same note (or the category name when there is none), amount under the threshold.
 */
export function antOccurrences(
  group: AntGroup,
  month: string,
  thresholdCents: Cents,
  transactions: readonly OccurrenceSource[],
  categoryNames: ReadonlyMap<string, string>,
): AntOccurrence[] {
  const key = antKey(group)
  return transactions
    .filter((t) => {
      if (t.kind !== 'expense' || t.status !== 'posted' || !t.categoryId) return false
      if (t.occurredOn.slice(0, 7) !== month.slice(0, 7) || t.amountCents > thresholdCents) return false
      const norm = (t.note?.trim() || categoryNames.get(t.categoryId) || '').toLowerCase()
      return norm !== '' && `${t.categoryId}|${norm}` === key
    })
    .map((t) => ({ id: t.id, date: t.occurredOn, amountCents: t.amountCents, note: t.note?.trim() || null }))
    .sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)))
}

export interface AntFrequency {
  perWeek: number
  /** "unas 4 veces por semana"; empty when there is nothing to say. */
  label: string
  /** Weekday (Monday = 0) that clearly stands out, else null. */
  busiestDay: number | null
}

/** Plain-language rhythm of `count` purchases over `daysObserved` days, from the real dates. */
export function antFrequency(dates: readonly IsoDate[], daysObserved: number): AntFrequency {
  const count = dates.length
  if (count === 0 || daysObserved <= 0) return { perWeek: 0, label: '', busiestDay: null }
  const perWeek = (count * 7) / daysObserved
  return { perWeek, label: frequencyLabel(count, perWeek, daysObserved), busiestDay: clearBusiestDay(dates) }
}

function frequencyLabel(count: number, perWeek: number, daysObserved: number): string {
  if (count === 1) return 'una sola vez'
  if (perWeek >= 6) return 'casi todos los días'
  if (perWeek >= 1.5) return `unas ${Math.round(perWeek)} veces por semana`
  if (perWeek >= 0.85) return 'una vez por semana'
  const perMonth = Math.max(2, Math.round((count * 30) / daysObserved))
  return `unas ${perMonth} veces por mes`
}

/** A weekday only counts as "the day" when it is alone at the top and has at least 2 purchases. */
function clearBusiestDay(dates: readonly IsoDate[]): number | null {
  const counts = [0, 0, 0, 0, 0, 0, 0]
  for (const d of dates) counts[weekdayIndex(d)] = (counts[weekdayIndex(d)] ?? 0) + 1
  const top = busiestWeekdays(counts)
  const day = top.length === 1 ? top[0] : undefined
  return day !== undefined && (counts[day] ?? 0) >= 2 ? day : null
}

export function busiestDayLabel(day: number): string {
  return `Los ${WEEKDAY_NAMES[day]} es cuando más se repite`
}

export interface AntCost {
  totalCents: Cents
  averageCents: Cents
  monthlyCents: Cents
  yearlyCents: Cents
}

/** Cost at the current rhythm. The yearly figure is the database's projection (the one the ant insight uses). */
export function antCost(group: AntGroup): AntCost {
  return {
    totalCents: group.totalCents,
    averageCents: group.averageCents,
    monthlyCents: Math.round(group.yearlyProjectionCents / 12),
    yearlyCents: group.yearlyProjectionCents,
  }
}

export type TipPart = string | { cents: Cents }
export interface AntTip {
  id: 'cap' | 'treat' | 'delivery' | 'ride' | 'skip-one'
  parts: TipPart[]
}

const TREAT = /caf[eé]|kiosc|golosin|snack|medialun|alfajor|gaseosa|bebida|chicle|panader|merienda|helado/
const DELIVERY = /delivery|pedidos|rappi|almuerzo|vianda|comida|rotiser|fast food/
const RIDE = /uber|taxi|remis|cabify|didi|viaje|transporte/

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

/**
 * Up to three short, warm tips for an ant, chosen by its type and by its numbers. Rule-based and deterministic.
 * Amounts come as `{ cents }` parts so the screen can render them hide-aware.
 */
export function antTips(
  group: Pick<AntGroup, 'label' | 'categoryName' | 'count' | 'averageCents' | 'yearlyProjectionCents'>,
  perWeek: number,
): AntTip[] {
  const text = norm(`${group.label} ${group.categoryName}`)
  const tips: AntTip[] = []
  const perWeekNow = Math.round(perWeek)
  if (perWeekNow >= 3) {
    const capCount = Math.max(1, Math.ceil(perWeekNow * 0.6))
    const saved = Math.round((group.yearlyProjectionCents * (perWeekNow - capCount)) / perWeekNow)
    tips.push({
      id: 'cap',
      parts: [
        'Probá un tope semanal de ',
        { cents: group.averageCents * capCount },
        ` (${capCount} ${capCount === 1 ? 'compra' : 'compras'}): ahorrarías `,
        { cents: saved },
        ' al año.',
      ],
    })
  }
  if (TREAT.test(text)) {
    tips.push({
      id: 'treat',
      parts: ['Llevarte algo de casa un par de días por semana, en un termo o una vianda, te alivia el bolsillo sin sacarte el gusto.'],
    })
  } else if (DELIVERY.test(text)) {
    tips.push({
      id: 'delivery',
      parts: ['Cocinar de más un día y dejar porciones listas para la semana te saca de apuro cuando no hay ganas de cocinar.'],
    })
  } else if (RIDE.test(text)) {
    tips.push({
      id: 'ride',
      parts: ['Para los trayectos cortos, probá combinar con transporte público o caminar uno o dos de esos viajes.'],
    })
  }
  if (tips.length < 2 && group.count >= 3) {
    tips.push({
      id: 'skip-one',
      parts: [
        'Si salteás una compra de cada tres, ahorrarías unos ',
        { cents: Math.round(group.yearlyProjectionCents / 3) },
        ' al año. Solo si te cuadra.',
      ],
    })
  }
  return tips.slice(0, 3)
}

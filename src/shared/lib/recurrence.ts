import type { Cents } from './money'
import { addDays, monthRange, type IsoDate } from './month'

/**
 * Frequencies shared by fixed expenses and subscriptions. 'weekly' repeats on the weekday of its first due date
 * (mirrors public.recurring_step_days: a later 'biweekly' is one more entry in STEP_DAYS and PERIODS_PER_YEAR).
 */
export type RecurrencePeriod = 'weekly' | 'monthly' | 'bimonthly' | 'yearly'

/** Days between two due dates of the fixed-step frequencies (the calendar-month ones are not listed). */
const STEP_DAYS: Partial<Record<RecurrencePeriod, number>> = { weekly: 7 }

/** How many charges a frequency makes in a year (weekly: 52, the standard estimate). */
const PERIODS_PER_YEAR: Record<RecurrencePeriod, number> = {
  weekly: 52,
  monthly: 12,
  bimonthly: 6,
  yearly: 1,
}

/** True for the frequencies that repeat every N days (weekly) instead of on a day of the month. */
export function isStepPeriod(period: RecurrencePeriod): boolean {
  return STEP_DAYS[period] !== undefined
}

/** Monthly-equivalent of one charge, to the cent: amount x periods per year / 12 (weekly: x 52 / 12). */
export function monthlyEquivalentCents(amountCents: Cents, period: RecurrencePeriod): Cents {
  return Math.round((amountCents * PERIODS_PER_YEAR[period]) / 12)
}

/** The same figure without rounding, for sums that round once at the end. */
export function monthlyEquivalentExact(amountCents: Cents, period: RecurrencePeriod): number {
  return (amountCents * PERIODS_PER_YEAR[period]) / 12
}

/** What a frequency costs in a year at the current amount (weekly: x 52, monthly: x 12, yearly: x 1). */
export function yearlyEquivalentCents(amountCents: Cents, period: RecurrencePeriod): Cents {
  return amountCents * PERIODS_PER_YEAR[period]
}

function dayNumber(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/**
 * Due dates of a step series (anchor + step * n, any n, also before the anchor) that fall inside [from, through].
 * Any date of the series works as the anchor (the next due date is the usual one).
 */
export function stepDatesBetween(
  anchor: IsoDate,
  period: RecurrencePeriod,
  from: IsoDate,
  through: IsoDate,
): IsoDate[] {
  const step = STEP_DAYS[period]
  if (step === undefined || through < from) return []
  const offset = (((dayNumber(from) - dayNumber(anchor)) % step) + step) % step
  const out: IsoDate[] = []
  for (let date = addDays(from, offset === 0 ? 0 : step - offset); date <= through; date = addDays(date, step)) {
    out.push(date)
  }
  return out
}

/** Dates of a weekly series inside the calendar month that contains `month` (a real month holds 4 or 5). */
export function weeklyDatesInMonth(anchor: IsoDate, month: IsoDate): IsoDate[] {
  const { from, to } = monthRange(month)
  return stepDatesBetween(anchor, 'weekly', from, to)
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const

/** "lunes" ... "domingo" for an ISO date. */
export function weekdayName(date: IsoDate): string {
  return WEEKDAYS[dayNumberToWeekday(date)] as string
}

function dayNumberToWeekday(date: IsoDate): number {
  // 1970-01-01 was a Thursday (4).
  return (((dayNumber(date) + 4) % 7) + 7) % 7
}

/** "los lunes" / "los sábados": the weekday of a weekly series, plural, for "Todos los lunes". */
export function weekdayPlural(date: IsoDate): string {
  const name = weekdayName(date)
  return name.endsWith('s') ? name : `${name}s`
}

/** "Todos los lunes": how a weekly series reads, from any date of it. */
export function weeklyRhythmText(date: IsoDate): string {
  return `Todos los ${weekdayPlural(date)}`
}

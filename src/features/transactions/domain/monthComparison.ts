import type { Cents } from '@/shared/lib/money'
import { daysInMonth, monthStart, shiftMonth, type IsoDate } from '@/shared/lib/month'
import type { DailyTotal } from '@/features/dashboard/domain/monthSummary'
import { statisticsKind, type EntryKind, type Transaction } from './transaction'

export interface MonthComparison {
  kind: EntryKind
  currentMonth: IsoDate
  previousMonth: IsoDate
  currentCents: Cents
  previousCents: Cents
  /** Whole-percent change versus the previous month; null when the previous month has nothing to compare to. */
  deltaPct: number | null
  /** True when the expense figures come from the month summary, which also adds the person's own share of group expenses. */
  includesGroupShare?: boolean
  /** Part of `currentCents` that is the person's share of group expenses: it is not a movement of the list. */
  groupShareCents?: Cents
  /** Money moved to savings in `currentMonth` (shown apart: it is not part of the figures above). */
  savedCents?: Cents
}

function sumUpTo(
  transactions: readonly Transaction[],
  kind: EntryKind,
  month: IsoDate,
  lastDay: number,
  categoryId: string | null = null,
): Cents {
  const prefix = month.slice(0, 7)
  let total = 0
  for (const tx of transactions) {
    if (statisticsKind(tx) !== kind || !tx.occurredOn.startsWith(prefix)) continue
    if (categoryId !== null && tx.categoryId !== categoryId) continue
    if (Number(tx.occurredOn.slice(8, 10)) <= lastDay) total += tx.amountCents
  }
  return total
}

/**
 * One month against the previous one up to the same day of the month (so a month in progress is compared fairly).
 * A finished month is compared whole. With a `categoryId`, both months only add up that category.
 */
export function compareMonths(
  transactions: readonly Transaction[],
  kind: EntryKind,
  month: IsoDate,
  today: IsoDate,
  categoryId: string | null = null,
): MonthComparison {
  const currentMonth = monthStart(month)
  const previousMonth = shiftMonth(currentMonth, -1)
  const lastDay =
    currentMonth === monthStart(today) ? Number(today.slice(8, 10)) : daysInMonth(currentMonth)
  const currentCents = sumUpTo(transactions, kind, currentMonth, lastDay, categoryId)
  const previousCents = sumUpTo(
    transactions,
    kind,
    previousMonth,
    Math.min(lastDay, daysInMonth(previousMonth)),
    categoryId,
  )
  const deltaPct =
    previousCents > 0 ? Math.round(((currentCents - previousCents) / previousCents) * 100) : null
  return { kind, currentMonth, previousMonth, currentCents, previousCents, deltaPct }
}

function dailyUpTo(daily: readonly DailyTotal[], lastDay: number): Cents {
  let total = 0
  for (const d of daily) if (Number(d.day.slice(8, 10)) <= lastDay) total += d.expenseCents
  return total
}

/**
 * Spending of a month against the previous one up to the same day, from the month summaries' daily totals. Unlike
 * `compareMonths` these include the person's own share of group expenses, so the figures match Home. Only for the
 * unfiltered expense view: the daily totals are not split by category.
 */
export function compareMonthsFromDaily(
  currentDaily: readonly DailyTotal[],
  previousDaily: readonly DailyTotal[],
  month: IsoDate,
  today: IsoDate,
): MonthComparison {
  const currentMonth = monthStart(month)
  const previousMonth = shiftMonth(currentMonth, -1)
  const lastDay =
    currentMonth === monthStart(today) ? Number(today.slice(8, 10)) : daysInMonth(currentMonth)
  const currentCents = dailyUpTo(currentDaily, lastDay)
  const previousCents = dailyUpTo(previousDaily, Math.min(lastDay, daysInMonth(previousMonth)))
  const deltaPct =
    previousCents > 0 ? Math.round(((currentCents - previousCents) / previousCents) * 100) : null
  return {
    kind: 'expense',
    currentMonth,
    previousMonth,
    currentCents,
    previousCents,
    deltaPct,
    includesGroupShare: true,
  }
}

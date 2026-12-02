import type { Cents } from '@/shared/lib/money'
import { daysInMonth, monthStart, shiftMonth, type IsoDate } from '@/shared/lib/month'
import { countsInStatistics, type EntryKind, type Transaction } from './transaction'

export interface MonthComparison {
  kind: EntryKind
  currentMonth: IsoDate
  previousMonth: IsoDate
  currentCents: Cents
  previousCents: Cents
  /** Whole-percent change versus the previous month; null when the previous month has nothing to compare to. */
  deltaPct: number | null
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
    if (!countsInStatistics(tx) || tx.kind !== kind || !tx.occurredOn.startsWith(prefix)) continue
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

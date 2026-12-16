import type { Cents } from '@/shared/lib/money'
import type { MonthTotals } from './stats'

export interface MonthResult {
  kind: 'surplus' | 'shortfall'
  cents: Cents
}

/** What was left (income > expenses) or missing (expenses > income) in a month; null when both are zero or equal. */
export function monthResult(incomeCents: Cents, expenseCents: Cents): MonthResult | null {
  if (incomeCents === 0 && expenseCents === 0) return null
  if (incomeCents > expenseCents) return { kind: 'surplus', cents: incomeCents - expenseCents }
  if (expenseCents > incomeCents) return { kind: 'shortfall', cents: expenseCents - incomeCents }
  return null
}

/**
 * Drops the empty months (both totals zero) before the first month with data, keeping at least the last month
 * (the one being looked at) and the one before it when there is one. Months in between always stay.
 */
export function trimEmptyMonths<T extends MonthTotals>(months: readonly T[]): T[] {
  const firstWithData = months.findIndex((m) => m.incomeCents !== 0 || m.expenseCents !== 0)
  const start = Math.max(
    0,
    Math.min(firstWithData === -1 ? months.length : firstWithData, months.length - 2),
  )
  return months.slice(start)
}

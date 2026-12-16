import { daysInMonth, type IsoDate } from '@/shared/lib/month'
import type { Cents } from '@/shared/lib/money'
import type { DailyTotal } from './monthSummary'

export interface MonthComparison {
  /** Whole percent difference against the previous month at the same day, always >= 0. */
  percent: number
  direction: 'more' | 'less' | 'same'
}

/** What the previous month had spent by `dayOfMonth` (clamped to its length: 31 vs a 30-day month). */
export function spentByDay(
  daily: readonly DailyTotal[],
  month: IsoDate,
  dayOfMonth: number,
): Cents {
  const limit = Math.min(dayOfMonth, daysInMonth(month))
  return daily.reduce(
    (sum, d) => (Number(d.day.slice(8, 10)) <= limit ? sum + d.expenseCents : sum),
    0,
  )
}

/**
 * Month-to-date spending against the previous month at the same day of the month.
 * Null when the previous month has nothing to compare with (missing or zero).
 */
export function compareWithPreviousMonth(input: {
  currentCents: Cents
  previousMonth: IsoDate
  previousDaily: readonly DailyTotal[] | undefined
  dayOfMonth: number
}): MonthComparison | null {
  if (!input.previousDaily) return null
  const previous = spentByDay(input.previousDaily, input.previousMonth, input.dayOfMonth)
  if (previous <= 0) return null
  const percent = Math.round((Math.abs(input.currentCents - previous) / previous) * 100)
  if (percent === 0) return { percent: 0, direction: 'same' }
  return { percent, direction: input.currentCents > previous ? 'more' : 'less' }
}

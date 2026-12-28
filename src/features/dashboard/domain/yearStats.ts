import type { Cents } from '@/shared/lib/money'
import type { IsoDate } from '@/shared/lib/month'

export interface YearMonth {
  month: IsoDate
  /** Spending of the month, without money moved to savings. */
  cents: Cents
}

export interface YearStats {
  /** Spending of the whole year so far, the month in progress included. */
  totalCents: Cents
  /** Closed months (not the one in progress) with spending: the only ones that feed the average and the ranking. */
  closed: YearMonth[]
  /** Mean of the closed months with spending; null when there is none yet. */
  averageCents: Cents | null
  /** Months tied at the highest / lowest spending among the closed ones (empty without closed months). */
  top: YearMonth[]
  lightest: YearMonth[]
  /** Comparing needs at least two closed months that are not all equal; with one month there is nothing to compare. */
  canCompare: boolean
  /** Tallest bar of the chart (never 0, so heights are always defined). */
  scaleCents: Cents
}

/**
 * How the "Tu año" figures are computed:
 * - Average: total of the closed months that had spending / how many they are. The month in progress is left out (it is
 *   incomplete) and so are months without spending (before the person started using Moni).
 * - Top / lightest month: among those same closed months; ties keep every tied month.
 * - Comparisons (vs average, ranking, "más gastador / más liviano") only when there are two or more closed months and
 *   they are not all the same amount.
 */
export function yearStats(months: readonly YearMonth[], currentMonth: IsoDate): YearStats {
  const closed = months.filter((m) => m.month < currentMonth && m.cents > 0)
  const totalCents = months.reduce((s, m) => s + m.cents, 0)
  const averageCents = closed.length ? Math.round(closed.reduce((s, m) => s + m.cents, 0) / closed.length) : null
  const high = Math.max(0, ...closed.map((m) => m.cents))
  const low = closed.length ? Math.min(...closed.map((m) => m.cents)) : 0
  const canCompare = closed.length >= 2 && high !== low
  return {
    totalCents,
    closed,
    averageCents,
    top: closed.filter((m) => m.cents === high),
    lightest: closed.filter((m) => m.cents === low),
    canCompare,
    scaleCents: Math.max(1, ...months.map((m) => m.cents)),
  }
}

/** Whole-percent distance of `cents` from the average; null when there is no average to compare with. */
export function percentVsAverage(cents: Cents, averageCents: Cents | null): number | null {
  if (!averageCents) return null
  return Math.round(((cents - averageCents) / averageCents) * 100)
}

/** "marzo", "marzo y mayo", "marzo, mayo y julio". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`
}

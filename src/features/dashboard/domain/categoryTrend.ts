import type { Cents } from '@/shared/lib/money'
import type { CategorySlice } from './monthSummary'

/**
 * Whole-percentage change of one category against the previous month (positive = spent more).
 * Null without a previous amount to compare against, or when the rounded change is 0.
 */
export function categoryTrend(
  currentCents: Cents,
  previousCents: Cents | null | undefined,
): number | null {
  if (previousCents === null || previousCents === undefined || previousCents <= 0) return null
  const change = Math.round(((currentCents - previousCents) / previousCents) * 100)
  return change === 0 ? null : change
}

/** Trend per category id, only for categories with a meaningful comparison. */
export function categoryTrends(
  current: readonly CategorySlice[],
  previous: readonly CategorySlice[] | null,
): Map<string, number> {
  const result = new Map<string, number>()
  if (!previous) return result
  const before = new Map(previous.map((s) => [s.categoryId, s.amountCents]))
  for (const s of current) {
    const trend = categoryTrend(s.amountCents, before.get(s.categoryId))
    if (trend !== null) result.set(s.categoryId, trend)
  }
  return result
}

import type { Cents } from '@/shared/lib/money'
import { shiftMonth, type IsoDate } from '@/shared/lib/month'
import type { CategorySlice } from './monthSummary'

// Estadísticas: pure helpers over the summaries the dashboard already fetches.

// Kept so existing imports keep working; the value lives in one place shared with Salud financiera.
export { SAVINGS_GOAL_PERCENT } from '@/shared/lib/savingsGoal'
export const OTHER_ID = '__others__'

export interface LegendSlice {
  id: string
  name: string
  color: string | null
  amountCents: Cents
  /** Share of the total, 0..100 (one decimal is not shown: the UI rounds). */
  percent: number
}

export interface RankedCategories {
  /** The biggest categories, by amount desc. */
  top: LegendSlice[]
  /** The aggregated "Otras N" row, or null when everything fits in `top`. */
  others: LegendSlice | null
  /** The individual categories folded into `others`, by amount desc. */
  rest: LegendSlice[]
}

/**
 * Ranks categories by amount: the top `top` plus an "Otras N" aggregate with its individual members. When only
 * one category would be left over it is shown as itself (an "Otras 1" would only hide a name). Percentages are
 * against the sum of all categories.
 */
export function rankCategories(slices: readonly CategorySlice[], top = 5): RankedCategories {
  const sorted = slices.filter((s) => s.amountCents > 0).sort((a, b) => b.amountCents - a.amountCents)
  const total = sorted.reduce((s, c) => s + c.amountCents, 0)
  if (total <= 0) return { top: [], others: null, rest: [] }
  const pct = (cents: Cents) => (cents / total) * 100
  const toLegend = (s: CategorySlice): LegendSlice => ({
    id: s.categoryId,
    name: s.name,
    color: s.color,
    amountCents: s.amountCents,
    percent: pct(s.amountCents),
  })
  if (sorted.length <= top + 1) return { top: sorted.map(toLegend), others: null, rest: [] }
  const rest = sorted.slice(top).map(toLegend)
  const restCents = rest.reduce((s, c) => s + c.amountCents, 0)
  return {
    top: sorted.slice(0, top).map(toLegend),
    others: {
      id: OTHER_ID,
      name: `Otras ${rest.length}`,
      color: null,
      amountCents: restCents,
      percent: pct(restCents),
    },
    rest,
  }
}

export interface MonthTotals {
  month: IsoDate
  incomeCents: Cents
  expenseCents: Cents
}

/** The `count` months ending at `latest`, oldest first. */
export function lastMonths(latest: IsoDate, count: number): IsoDate[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(latest, i - (count - 1)))
}

/** Bar heights (0..1) for expenses and incomes, scaled to the biggest value shown. */
export function barScale(months: readonly MonthTotals[]): { expense: number; income: number }[] {
  const max = Math.max(1, ...months.flatMap((m) => [m.expenseCents, m.incomeCents]))
  return months.map((m) => ({ expense: m.expenseCents / max, income: m.incomeCents / max }))
}

/**
 * How much a period's spending changed against the previous one, as a whole percentage (positive = spent more).
 * Null without a previous period to compare against (no data, or it had no spending at all).
 */
export function expenseDelta(currentCents: Cents, previousCents: Cents | null): number | null {
  if (previousCents === null || previousCents <= 0) return null
  return Math.round(((currentCents - previousCents) / previousCents) * 100)
}

/** Adds the same category across several months (the "6 meses" and "Año" ranges). Percentages are recomputed. */
export function mergeCategories(months: readonly (readonly CategorySlice[])[]): CategorySlice[] {
  const byId = new Map<string, CategorySlice>()
  for (const slices of months) {
    for (const s of slices) {
      const known = byId.get(s.categoryId)
      byId.set(s.categoryId, known ? { ...known, amountCents: known.amountCents + s.amountCents } : { ...s })
    }
  }
  const merged = [...byId.values()]
  const total = merged.reduce((sum, s) => sum + Math.max(0, s.amountCents), 0)
  return merged.map((s) => ({ ...s, percent: total > 0 ? (Math.max(0, s.amountCents) / total) * 100 : 0 }))
}

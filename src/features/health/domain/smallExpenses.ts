import type { AntExpenses } from '@/features/insights/domain/ants'
import type { Cents } from '@/shared/lib/money'

// "Gastos hormiga del mes": a summary of what `get_ant_expenses` already detected (the threshold and the grouping are
// decided by the database and parsed by insights/domain/ants.ts). Only the presentation numbers are derived here.

export const TOP_ANT_LABELS = 3

export interface SmallExpensesSummary {
  totalCents: Cents
  /** How many small purchases the groups add up to. */
  count: number
  /** Labels of the biggest groups, most expensive first (at most TOP_ANT_LABELS). */
  topLabels: string[]
}

/** Null when there are no small repeated expenses this month (or nothing loaded yet). */
export function summarizeSmallExpenses(ants: Pick<AntExpenses, 'monthTotalCents' | 'groups'> | undefined): SmallExpensesSummary | null {
  if (!ants || ants.groups.length === 0 || ants.monthTotalCents <= 0) return null
  const sorted = [...ants.groups].sort((a, b) => b.totalCents - a.totalCents)
  return {
    totalCents: ants.monthTotalCents,
    count: sorted.reduce((sum, g) => sum + g.count, 0),
    topLabels: sorted.slice(0, TOP_ANT_LABELS).map((g) => g.label),
  }
}

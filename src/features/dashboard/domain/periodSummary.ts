import { z } from 'zod'
import { toCents, type Cents } from '@/shared/lib/money'
import { withoutSavings, type CategorySlice, type DailyTotal } from './monthSummary'

// Shape returned by public.get_period_summary: the month summary totals/by_category/daily for a date range.
const cents = z.number().transform((value) => toCents(value))

const rawPeriodSchema = z.object({
  income: cents,
  expense: cents,
  savings_out: cents.optional().default(0),
  savings_in: cents.optional().default(0),
  balance: cents,
  by_category: z.array(
    z.object({
      category_id: z.string(),
      name: z.string(),
      color: z.string(),
      icon: z.string(),
      amount: cents,
      percent: z.number().nullable(),
    }),
  ),
  daily: z.array(z.object({ day: z.string(), expense: cents, income: cents })),
})

export interface PeriodSummary {
  incomeCents: Cents
  /** Spending WITHOUT `savingsOutCents` (saving is not spending). */
  expenseCents: Cents
  /** Money moved to savings (NOT part of expenseCents). Missing = 0. */
  savingsOutCents?: Cents
  /** Money withdrawn from savings back to an account (never income). Missing = 0. */
  savingsInCents?: Cents
  balanceCents: Cents
  byCategory: CategorySlice[]
  /** Only days with activity. */
  daily: DailyTotal[]
}

export function parsePeriodSummary(payload: unknown): PeriodSummary {
  const raw = rawPeriodSchema.parse(payload)
  const byCategory = raw.by_category.map((c) => ({
    categoryId: c.category_id,
    name: c.name,
    color: c.color,
    icon: c.icon,
    amountCents: c.amount,
    percent: c.percent ?? 0,
  }))
  const spending = withoutSavings(raw.expense, raw.savings_out, byCategory)
  return {
    incomeCents: raw.income,
    expenseCents: spending.expenseCents,
    savingsOutCents: raw.savings_out,
    savingsInCents: raw.savings_in,
    balanceCents: raw.income - spending.expenseCents,
    byCategory: spending.slices,
    daily: raw.daily.map((d) => ({ day: d.day, expenseCents: d.expense, incomeCents: d.income })),
  }
}

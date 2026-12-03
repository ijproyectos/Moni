import { z } from 'zod'
import { toCents, type Cents } from '@/shared/lib/money'

// Shape returned by public.get_month_summary. Amounts arrive as JSON numbers and become cents here.
const cents = z.number().transform((value) => toCents(value))

const rawSummarySchema = z.object({
  income: cents,
  expense: cents,
  /** Money moved to savings this month; already INCLUDED in `expense`. Absent in older responses. */
  savings_out: cents.optional().default(0),
  /** Money withdrawn from savings back to an account; never income. */
  savings_in: cents.optional().default(0),
  balance: cents,
  available_balance: cents,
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
  recent: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      amount: cents,
      occurred_on: z.string(),
      note: z.string().nullable(),
      account_id: z.string().nullable(),
      account_name: z.string(),
      category_name: z.string().nullable(),
      category_color: z.string().nullable(),
      category_icon: z.string().nullable(),
    }),
  ),
})

export interface CategorySlice {
  categoryId: string
  name: string
  color: string
  icon: string
  amountCents: Cents
  percent: number
}

/** Virtual bucket for money moved to savings (counted as expense). It has no row in `categories`. */
export const SAVINGS_OUT_CATEGORY_ID = 'savings:out'

/**
 * Shares of group expenses come back as virtual categories (`template:<slug>`, `template:none`) that have
 * no row in `categories`: they render from the payload but cannot be used to filter or drill down.
 */
export function isVirtualCategoryId(categoryId: string): boolean {
  return categoryId.startsWith('template:') || categoryId === SAVINGS_OUT_CATEGORY_ID
}

export interface DailyTotal {
  day: string
  expenseCents: Cents
  incomeCents: Cents
}

export interface RecentMovement {
  id: string
  kind: string
  amountCents: Cents
  occurredOn: string
  note: string | null
  accountId: string | null
  accountName: string
  categoryName: string | null
  categoryColor: string | null
  categoryIcon: string | null
  /** Group of a group expense or payment (null for personal movements). */
  groupName?: string | null
}

export interface MonthSummary {
  incomeCents: Cents
  /** Includes `savingsOutCents`. */
  expenseCents: Cents
  /** Money moved to savings (part of expenseCents). Missing = 0. */
  savingsOutCents?: Cents
  /** Money withdrawn from savings back to an account (never income). Missing = 0. */
  savingsInCents?: Cents
  balanceCents: Cents
  /** Sum of active ARS account balances, independent of the selected month. */
  availableBalanceCents: Cents
  byCategory: CategorySlice[]
  /** Only days with activity. */
  daily: DailyTotal[]
  recent: RecentMovement[]
}

export function parseMonthSummary(payload: unknown): MonthSummary {
  const raw = rawSummarySchema.parse(payload)
  return {
    incomeCents: raw.income,
    expenseCents: raw.expense,
    savingsOutCents: raw.savings_out,
    savingsInCents: raw.savings_in,
    balanceCents: raw.balance,
    availableBalanceCents: raw.available_balance,
    byCategory: raw.by_category.map((c) => ({
      categoryId: c.category_id,
      name: c.name,
      color: c.color,
      icon: c.icon,
      amountCents: c.amount,
      percent: c.percent ?? 0,
    })),
    daily: raw.daily.map((d) => ({ day: d.day, expenseCents: d.expense, incomeCents: d.income })),
    recent: raw.recent.map((r) => ({
      id: r.id,
      kind: r.kind,
      amountCents: r.amount,
      occurredOn: r.occurred_on,
      note: r.note,
      accountId: r.account_id,
      accountName: r.account_name,
      categoryName: r.category_name,
      categoryColor: r.category_color,
      categoryIcon: r.category_icon,
    })),
  }
}

import { expectedIncomeCents } from '@/features/dashboard/domain/dailyAllowance'
import type { BudgetStatus } from '@/features/budgets/domain/budget'
import type { Payment } from '@/features/fixedExpenses/domain/fixedExpense'
import type { SubscriptionCharge } from '@/features/subscriptions/domain/subscription'
import type { PlanInstallmentRow } from '@/features/cards/domain/plans'
import type { Cents } from '@/shared/lib/money'
import { type IsoDate } from '@/shared/lib/month'
import type { HealthMonthInput } from './healthScore'

export interface MonthFigures {
  incomeCents: Cents
  /** Gross expenses of the month, INCLUDING money moved to savings. */
  expenseCents: Cents
  /** Part of `expenseCents` that was moved to savings (Ahorro). Missing = 0. */
  savingsOutCents?: Cents
}

/** What the person consumed in the month: expenses without the money moved to savings (saving is not spending). */
export function consumptionCents(figures: MonthFigures): Cents {
  return Math.max(0, figures.expenseCents - (figures.savingsOutCents ?? 0))
}

export interface HealthSources {
  /** Months to score, oldest first, "YYYY-MM-01". The last one is the current month. */
  months: readonly IsoDate[]
  /** Income and expenses per month, same order; undefined while a month has not loaded. */
  summaries: readonly (MonthFigures | undefined)[]
  /**
   * Installments of the person's active purchases (never voided), confirmed AND scheduled, whatever their date. The
   * "Cuotas / ingresos" factor measures what the person has committed to pay in a month, so an installment counts in the
   * month of its statement closing whether or not it has been confirmed yet.
   */
  installments: readonly Pick<PlanInstallmentRow, 'status' | 'amountCents' | 'closingOn'>[]
  fixedPayments: readonly Pick<Payment, 'status' | 'amountCents' | 'paidOn' | 'voidedElsewhere'>[]
  subscriptionCharges: readonly Pick<SubscriptionCharge, 'status' | 'amountCents' | 'dueOn' | 'voidedElsewhere'>[]
  /** True when the person has at least one fixed expense or subscription (even if nothing was paid in a month). */
  hasFixedOrSubscriptions: boolean
  /** Budget status per month, same order; undefined while loading. */
  budgets: readonly (readonly BudgetStatus[] | undefined)[]
  /** Registered ARS savings balance (Ahorros + Metas); null when the person has no savings records. Optional: absent = null. */
  savingsBalanceCents?: Cents | null
}

const inMonth = (date: IsoDate, month: IsoDate) => date.slice(0, 7) === month.slice(0, 7)

/** Share (0..1) of budgets whose spending is within the limit; null without budgets. */
export function budgetCompliance(budgets: readonly Pick<BudgetStatus, 'state'>[] | undefined): number | null {
  if (!budgets || budgets.length === 0) return null
  return budgets.filter((b) => b.state !== 'over').length / budgets.length
}

/**
 * Months of consumption the savings balance covers: balance / average monthly consumption (expenses without money moved
 * to savings) of the months that have any. Null without savings records or without consumption to average; never below 0.
 */
export function cushionMonths(
  balanceCents: Cents | null | undefined,
  summaries: readonly (MonthFigures | undefined)[],
): number | null {
  if (balanceCents === null || balanceCents === undefined) return null
  const consumptions = summaries.flatMap((s) => (s ? [consumptionCents(s)] : [])).filter((c) => c > 0)
  if (consumptions.length === 0) return null
  const average = consumptions.reduce((sum, c) => sum + c, 0) / consumptions.length
  return Math.max(0, balanceCents) / average
}

/**
 * Turns what the app already knows into one HealthMonthInput per month:
 *  - income: the month's income; for the current month the expected income (larger of what came in and the average of the
 *    previous months), so a month that has not received its salary yet is not scored as if it had none;
 *  - installments: COMMITMENT of the month: sum of the installments (posted or scheduled, not voided) whose statement
 *    closes in the month, or null when the window has none;
 *  - fixed: fixed-expense payments + subscription charges posted in the month, or null when the person has none;
 *  - budget: share of budgets within their limit;
 *  - cushion: point in time, so ONLY the current month carries it (past months: null, there are no historical balances).
 * A month whose summary has not loaded yields no input.
 */
export function buildHealthInputs(src: HealthSources): HealthMonthInput[] {
  const installmentRows = src.installments.filter((r) => r.status === 'posted' || r.status === 'scheduled')
  const hasInstallments = installmentRows.some((r) => src.months.some((m) => inMonth(r.closingOn, m)))
  const currentCushion = cushionMonths(src.savingsBalanceCents, src.summaries)
  const out: HealthMonthInput[] = []
  src.months.forEach((month, i) => {
    const figures = src.summaries[i]
    if (!figures) return
    const isCurrent = i === src.months.length - 1
    let income: Cents | null = figures.incomeCents > 0 ? figures.incomeCents : null
    if (isCurrent) {
      const previous = src.summaries
        .slice(0, i)
        .reverse()
        .map((s) => s?.incomeCents ?? 0)
      income = expectedIncomeCents(figures.incomeCents, previous)
    }
    const fixed = src.hasFixedOrSubscriptions
      ? src.fixedPayments
          .filter((p) => p.status === 'posted' && !p.voidedElsewhere && inMonth(p.paidOn, month))
          .reduce((s, p) => s + p.amountCents, 0) +
        src.subscriptionCharges
          .filter((c) => c.status === 'posted' && !c.voidedElsewhere && inMonth(c.dueOn, month))
          .reduce((s, c) => s + c.amountCents, 0)
      : null
    out.push({
      month,
      incomeCents: income,
      // Consumption: the money moved to savings does not lower the month's margin.
      expenseCents: consumptionCents(figures),
      installmentsCents: hasInstallments
        ? installmentRows.filter((r) => inMonth(r.closingOn, month)).reduce((s, r) => s + r.amountCents, 0)
        : null,
      fixedCents: fixed,
      budgetCompliance: budgetCompliance(src.budgets[i]),
      cushionMonths: isCurrent ? currentCushion : null,
    })
  })
  return out
}

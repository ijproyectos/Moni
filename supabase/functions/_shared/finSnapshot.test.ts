import { describe, expect, it } from 'vitest'
import {
  assessPaydayRisk,
  buildDebtSnapshot,
  buildSuggestedActions,
  computeSpendingPace,
  detectSubscriptionIncreases,
  detectUnusualCategorySpending,
  estimatePayday,
  freeMarginUntilPayday,
  projectEndOfMonth,
  summarizeAntExpenses,
  summarizeCreditCardDebt,
  summarizeInstallmentPlansDebt,
  summarizeMonthActivity,
  UNUSUAL_MIN_EXTRA_PESOS,
} from './finSnapshot.ts'

describe('estimatePayday', () => {
  it('reports no estimate without any income', () => {
    expect(estimatePayday([], '2026-11-29')).toEqual({
      lastPaydayOn: null,
      estimatedDayOfMonth: null,
      nextPaydayOn: null,
      monthsObserved: 0,
    })
  })

  it('picks the largest income per month and averages its day over up to 3 months', () => {
    const rows = [
      { occurred_on: '2026-09-05', amount: 5_000 }, // a small refund, not the salary
      { occurred_on: '2026-09-01', amount: 900_000 },
      { occurred_on: '2026-10-01', amount: 950_000 },
      { occurred_on: '2026-11-02', amount: 950_000 },
    ]
    const r = estimatePayday(rows, '2026-11-29')
    expect(r.monthsObserved).toBe(3)
    expect(r.lastPaydayOn).toBe('2026-11-02')
    expect(r.estimatedDayOfMonth).toBe(1) // round((1+1+2)/3) = 1
    expect(r.nextPaydayOn).toBe('2026-12-01')
  })

  it('projects next month when the estimated day already passed this month', () => {
    const rows = [{ occurred_on: '2026-10-05', amount: 100_000 }]
    expect(estimatePayday(rows, '2026-11-29').nextPaydayOn).toBe('2026-12-05')
  })

  it('projects this month when the estimated day has not happened yet', () => {
    const rows = [{ occurred_on: '2026-10-05', amount: 100_000 }]
    expect(estimatePayday(rows, '2026-11-01').nextPaydayOn).toBe('2026-11-05')
  })

  it('clamps a day-of-month estimate to short months', () => {
    const rows = [{ occurred_on: '2026-01-31', amount: 100_000 }]
    // Projecting day 31 into February (28 days in 2026) clamps to the 28th.
    expect(estimatePayday(rows, '2026-02-01').nextPaydayOn).toBe('2026-02-28')
  })
})

describe('summarizeMonthActivity', () => {
  it('separates fixed, installment and variable spending', () => {
    const r = summarizeMonthActivity({
      month: '2026-11',
      incomeRows: [{ occurred_on: '2026-11-01', amount: 900_000 }],
      expenseTotalPesos: 500_000,
      fixedPaymentRows: [{ amount: 150_000 }],
      subscriptionChargeRows: [{ amount: 20_000 }],
      installmentRows: [{ amount: 80_000 }, { amount: 20_000 }],
    })
    expect(r).toEqual({
      month: '2026-11',
      incomeTotalPesos: 900_000,
      expenseTotalPesos: 500_000,
      fixedTotalPesos: 170_000,
      installmentsTotalPesos: 100_000,
      variableTotalPesos: 230_000,
    })
  })

  it('floors variable spending at 0 instead of going negative', () => {
    const r = summarizeMonthActivity({
      month: '2026-11',
      incomeRows: [],
      expenseTotalPesos: 100_000,
      fixedPaymentRows: [{ amount: 90_000 }],
      subscriptionChargeRows: [],
      installmentRows: [{ amount: 50_000 }],
    })
    expect(r.variableTotalPesos).toBe(0)
  })
})

describe('freeMarginUntilPayday', () => {
  it('returns nulls without a projected payday', () => {
    const r = freeMarginUntilPayday({
      today: '2026-11-29',
      nextPaydayOn: null,
      incomeThisPeriodPesos: 900_000,
      committedRemainingPesos: 100_000,
      spentSoFarPesos: 500_000,
    })
    expect(r).toEqual({
      daysUntilPayday: null,
      marginPesos: null,
      dailyAvailablePesos: null,
      overspentPesos: null,
    })
  })

  it('computes margin and a daily figure spread over the remaining days (today included)', () => {
    const r = freeMarginUntilPayday({
      today: '2026-11-29',
      nextPaydayOn: '2026-12-01',
      incomeThisPeriodPesos: 900_000,
      committedRemainingPesos: 100_000,
      spentSoFarPesos: 700_000,
    })
    expect(r.daysUntilPayday).toBe(3)
    expect(r.marginPesos).toBe(100_000)
    expect(r.dailyAvailablePesos).toBe(round(100_000 / 3))
    expect(r.overspentPesos).toBe(0)
  })

  it('flags overspending with a zero daily figure instead of a negative one', () => {
    const r = freeMarginUntilPayday({
      today: '2026-11-29',
      nextPaydayOn: '2026-12-01',
      incomeThisPeriodPesos: 900_000,
      committedRemainingPesos: 100_000,
      spentSoFarPesos: 1_000_000,
    })
    expect(r.marginPesos).toBe(-200_000)
    expect(r.dailyAvailablePesos).toBe(0)
    expect(r.overspentPesos).toBe(200_000)
  })
})

describe('computeSpendingPace', () => {
  const cat = (id: string, name: string, amount: number) => ({ category_id: id, category_name: name, amount })

  it('compares current spending against last month and a 3-month average, per category', () => {
    const current = [cat('c1', 'Supermercado', 120_000), cat('c2', 'Delivery', 30_000)]
    const previousMonths = [
      [cat('c1', 'Supermercado', 100_000)],
      [cat('c1', 'Supermercado', 100_000), cat('c2', 'Delivery', 10_000)],
      [cat('c1', 'Supermercado', 80_000), cat('c2', 'Delivery', 20_000)],
    ]
    const pace = computeSpendingPace('2026-11', current, previousMonths)
    expect(pace.month).toBe('2026-11')
    expect(pace.currentTotalPesos).toBe(150_000)
    expect(pace.lastMonthTotalPesos).toBe(100_000)
    const c1 = pace.categories.find((c) => c.categoryId === 'c1')
    expect(c1?.threeMonthAveragePesos).toBe(round((100_000 + 100_000 + 80_000) / 3))
    // "Last month" is the last (most recent) entry of `previousMonths`, where c1 was 80.000.
    expect(c1?.changeVsLastMonthPercent).toBe(50) // (120000-80000)/80000
    const c2 = pace.categories.find((c) => c.categoryId === 'c2')
    expect(c2?.lastMonthPesos).toBe(20_000)
    expect(pace.categories[0]?.categoryId).toBe('c1') // sorted by current amount desc
  })

  it('returns null percentages instead of dividing by zero when there is no history', () => {
    const pace = computeSpendingPace('2026-11', [cat('c1', 'Nuevo', 50_000)], [])
    expect(pace.categories[0]?.changeVsLastMonthPercent).toBeNull()
    expect(pace.categories[0]?.changeVsAveragePercent).toBeNull()
    expect(pace.categories[0]?.threeMonthAveragePesos).toBe(0)
  })
})

describe('summarizeCreditCardDebt / summarizeInstallmentPlansDebt / buildDebtSnapshot', () => {
  it('computes utilization and leaves interest cost as null, never a guessed rate', () => {
    const debt = summarizeCreditCardDebt({
      account_id: 'card-1',
      account_name: 'Visa',
      debt_total: 250_000,
      credit_limit: 1_000_000,
      next_due_on: '2026-12-10',
    })
    expect(debt.utilizationPercent).toBe(25)
    expect(debt.minimumPaymentEquivalentPesos).toBe(250_000)
    expect(debt.monthlyInterestCostPesos).toBeNull()
  })

  it('reports no utilization and no minimum payment without a limit or without debt', () => {
    const noLimit = summarizeCreditCardDebt({
      account_id: 'card-1',
      account_name: 'Visa',
      debt_total: 10_000,
      credit_limit: null,
      next_due_on: null,
    })
    expect(noLimit.utilizationPercent).toBeNull()
    const noDebt = summarizeCreditCardDebt({
      account_id: 'card-2',
      account_name: 'Amex',
      debt_total: 0,
      credit_limit: 500_000,
      next_due_on: null,
    })
    expect(noDebt.minimumPaymentEquivalentPesos).toBeNull()
  })

  it('summarizes installment plans from future rows only, nearest due date first', () => {
    const plans = [
      { id: 'p1', description: 'Heladera', installments_count: 12, purchase_on: '2026-06-01' },
      { id: 'p2', description: 'Notebook', installments_count: 6, purchase_on: '2026-09-01' },
      { id: 'p3', description: 'Finalizada', installments_count: 3, purchase_on: '2026-01-01' },
    ]
    const future = [
      { installment_plan_id: 'p1', occurred_on: '2026-12-01', amount: 50_000 },
      { installment_plan_id: 'p1', occurred_on: '2027-01-01', amount: 50_000 },
      { installment_plan_id: 'p2', occurred_on: '2026-11-30', amount: 80_000 },
    ]
    const debts = summarizeInstallmentPlansDebt(plans, future)
    expect(debts).toHaveLength(2) // p3 has no future rows: fully paid, not debt
    expect(debts[0]?.planId).toBe('p2')
    expect(debts[0]?.installmentsRemaining).toBe(1)
    expect(debts[0]?.nextDueOn).toBe('2026-11-30')
    expect(debts[1]?.planId).toBe('p1')
    expect(debts[1]?.remainingBalancePesos).toBe(100_000)
    expect(debts[1]?.monthlyInterestCostPesos).toBeNull()

    const snapshot = buildDebtSnapshot(
      [{ account_id: 'card-1', account_name: 'Visa', debt_total: 250_000, credit_limit: 1_000_000, next_due_on: null }],
      plans,
      future,
    )
    expect(snapshot.totalCardBalancePesos).toBe(250_000)
    expect(snapshot.totalInstallmentBalancePesos).toBe(180_000)
    // The confirmed installments are already inside the card balance: they are not added again.
    expect(snapshot.totalDebtPesos).toBe(250_000)
    expect(snapshot.totalUnconfirmedInstallmentPesos).toBe(0)
  })

  it('tells confirmed installments (inside the card balance) from scheduled ones (not confirmed yet)', () => {
    const plans = [{ id: 'p1', description: 'Heladera', installments_count: 4, purchase_on: '2026-10-01' }]
    const rows = [
      { installment_plan_id: 'p1', occurred_on: '2026-11-05', amount: 50_000, status: 'posted' as const },
      { installment_plan_id: 'p1', occurred_on: '2026-12-05', amount: 50_000, status: 'scheduled' as const },
      { installment_plan_id: 'p1', occurred_on: '2027-01-05', amount: 50_000, status: 'scheduled' as const },
    ]
    const [debt] = summarizeInstallmentPlansDebt(plans, rows)
    expect(debt).toMatchObject({
      remainingBalancePesos: 150_000,
      confirmedRemainingPesos: 50_000,
      unconfirmedRemainingPesos: 100_000,
      unconfirmedInstallments: 2,
      nextInstallmentConfirmed: true,
    })
    const snapshot = buildDebtSnapshot([], plans, rows)
    expect(snapshot.totalUnconfirmedInstallmentPesos).toBe(100_000)
    // Card balance (it contains the one confirmed installment) + the two not confirmed yet, each peso once.
    const withCard = buildDebtSnapshot(
      [{ account_id: 'card-1', account_name: 'Visa', debt_total: 250_000, credit_limit: null, next_due_on: null }],
      plans,
      rows,
    )
    expect(withCard.totalDebtPesos).toBe(350_000)
    // Rows without a status are confirmed ones.
    expect(
      summarizeInstallmentPlansDebt(plans, [{ installment_plan_id: 'p1', occurred_on: '2026-11-05', amount: 1 }])[0],
    ).toMatchObject({ unconfirmedInstallments: 0, nextInstallmentConfirmed: true })
  })
})

describe('summarizeAntExpenses', () => {
  it('returns null without any ant spending', () => {
    expect(summarizeAntExpenses(null)).toBeNull()
    expect(summarizeAntExpenses({ month_total: 0, share_of_expenses: null, groups: [] })).toBeNull()
  })

  it('reports the total, the biggest group and half of it as the potential saving', () => {
    const r = summarizeAntExpenses({
      month_total: 40_000,
      share_of_expenses: 12,
      groups: [
        { label: 'cafe', total: 15_000 },
        { label: 'kiosco', total: 25_000 },
      ],
    })
    expect(r).toEqual({
      monthTotalPesos: 40_000,
      shareOfExpensesPercent: 12,
      topLabel: 'kiosco',
      potentialMonthlySavingsPesos: 20_000,
    })
  })
})

describe('detectSubscriptionIncreases', () => {
  const sub = (id: string, period: 'monthly' | 'yearly' = 'monthly') => ({
    id,
    status: 'active' as const,
    name: `Sub ${id}`,
    period,
  })

  it('flags a subscription whose last charge costs more than the one before it', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2026-10-01', amount: 1_000 },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 1_200 },
    ]
    const r = detectSubscriptionIncreases([sub('s1')], charges)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({
      subscriptionId: 's1',
      percent: 20,
      fromPesos: 1_000,
      toPesos: 1_200,
      monthlyExtraCostPesos: 200,
    })
  })

  it('ignores a rise in pesos caused only by the dollar when the charges are in USD', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2026-10-01', amount: 27_000, original_amount: 20 },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 29_700, original_amount: 20 },
    ]
    expect(detectSubscriptionIncreases([sub('s1')], charges)).toEqual([])
  })

  it('flags a real rise in dollars and measures it in dollars', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2026-10-01', amount: 27_000, original_amount: 20 },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 36_000, original_amount: 24 },
    ]
    const r = detectSubscriptionIncreases([sub('s1')], charges)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ percent: 20, fromUsd: 20, toUsd: 24, monthlyExtraCostPesos: 6_000 })
  })

  it('does not compare a dollar charge with a peso one (currency changed)', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2026-10-01', amount: 1_000, original_amount: null },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 36_000, original_amount: 24 },
    ]
    expect(detectSubscriptionIncreases([sub('s1')], charges)).toEqual([])
  })

  it('converts a yearly increase into a monthly-equivalent extra cost', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2025-11-01', amount: 12_000 },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 13_200 },
    ]
    const r = detectSubscriptionIncreases([sub('s1', 'yearly')], charges)
    expect(r[0]?.monthlyExtraCostPesos).toBe(100)
  })

  it('ignores paused subscriptions, flat/decreasing prices, and a single charge', () => {
    const charges = [
      { subscription_id: 's1', due_on: '2026-10-01', amount: 1_000 },
      { subscription_id: 's1', due_on: '2026-11-01', amount: 1_000 },
      { subscription_id: 's2', due_on: '2026-11-01', amount: 500 },
    ]
    expect(detectSubscriptionIncreases([sub('s1'), { ...sub('s2'), status: 'paused' }], charges)).toEqual([])
  })
})

describe('detectUnusualCategorySpending', () => {
  const cat = (id: string, name: string, amount: number) => ({ category_id: id, category_name: name, amount })

  it('flags a category at least 1.5x its average and at least the pesos floor above it', () => {
    const current = [cat('c1', 'Salidas', 60_000)]
    const previousMonths = [[cat('c1', 'Salidas', 20_000)], [cat('c1', 'Salidas', 20_000)]]
    const r = detectUnusualCategorySpending(current, previousMonths)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ categoryId: 'c1', currentPesos: 60_000, averagePesos: 20_000, extraPesos: 40_000 })
  })

  it('needs at least 2 previous months with spending in the category', () => {
    const current = [cat('c1', 'Salidas', 60_000)]
    expect(detectUnusualCategorySpending(current, [[cat('c1', 'Salidas', 20_000)]])).toEqual([])
  })

  it('respects the pesos floor even when the ratio is met', () => {
    const current = [cat('c1', 'Chico', 1_600)]
    const previousMonths = [[cat('c1', 'Chico', 1_000)], [cat('c1', 'Chico', 1_000)]]
    // ratio is 1.6x (over UNUSUAL_RATIO) but the extra (600) is well under the pesos floor.
    expect(UNUSUAL_MIN_EXTRA_PESOS).toBeGreaterThan(600)
    expect(detectUnusualCategorySpending(current, previousMonths)).toEqual([])
  })

  it('caps results to `limit`, largest extra first', () => {
    const current = [cat('c1', 'A', 100_000), cat('c2', 'B', 200_000)]
    const previousMonths = [
      [cat('c1', 'A', 20_000), cat('c2', 'B', 20_000)],
      [cat('c1', 'A', 20_000), cat('c2', 'B', 20_000)],
    ]
    const r = detectUnusualCategorySpending(current, previousMonths, 1)
    expect(r).toHaveLength(1)
    expect(r[0]?.categoryId).toBe('c2')
  })
})

describe('projectEndOfMonth', () => {
  it('runs the current pace forward to the end of the month', () => {
    const r = projectEndOfMonth({
      monthStart: '2026-11-01',
      today: '2026-11-10', // 10 days elapsed
      spentSoFarPesos: 100_000,
      incomeThisMonthPesos: 400_000,
    })
    expect(r.daysElapsed).toBe(10)
    expect(r.daysInMonth).toBe(30)
    expect(r.daysLeft).toBe(20)
    expect(r.projectedExpenseTotalPesos).toBe(300_000) // 100000/10*30
    expect(r.projectedSavingsPesos).toBe(100_000)
  })

  it('leaves the projected savings null without income', () => {
    const r = projectEndOfMonth({
      monthStart: '2026-11-01',
      today: '2026-11-10',
      spentSoFarPesos: 100_000,
      incomeThisMonthPesos: null,
    })
    expect(r.projectedSavingsPesos).toBeNull()
  })
})

describe('assessPaydayRisk', () => {
  it('flags risk outright on a negative balance', () => {
    const r = assessPaydayRisk({ balancePesos: -1_000, spentPesos: 0, daysElapsedInWindow: 1, daysUntilPayday: 5 })
    expect(r.severity).toBe('risk')
  })

  it('flags watch when the pace would fall a little short, risk when far short', () => {
    const watch = assessPaydayRisk({
      balancePesos: 9_000,
      spentPesos: 4_000,
      daysElapsedInWindow: 4,
      daysUntilPayday: 10,
    }) // pace 1000/day * 10 days = 10000 > 9000 balance, shortfall 1000 < balance
    expect(watch.severity).toBe('watch')

    const risk = assessPaydayRisk({
      balancePesos: 1_000,
      spentPesos: 4_000,
      daysElapsedInWindow: 4,
      daysUntilPayday: 10,
    }) // pace 1000/day * 10 days = 10000, shortfall 9000 >= balance 1000
    expect(risk.severity).toBe('risk')
  })

  it('reports no risk when the balance comfortably covers the pace', () => {
    const r = assessPaydayRisk({ balancePesos: 100_000, spentPesos: 1_000, daysElapsedInWindow: 5, daysUntilPayday: 5 })
    expect(r.severity).toBe('none')
  })
})

describe('buildSuggestedActions', () => {
  it('combines every signal and sorts by potential saving, largest first', () => {
    const actions = buildSuggestedActions({
      unusual: [{ categoryId: 'c1', categoryName: 'Salidas', currentPesos: 60_000, averagePesos: 20_000, extraPesos: 40_000, percent: 200 }],
      ants: { monthTotalPesos: 40_000, shareOfExpensesPercent: 10, topLabel: 'cafe', potentialMonthlySavingsPesos: 20_000 },
      subscriptionIncreases: [
        { subscriptionId: 's1', name: 'Sub', percent: 20, fromPesos: 1_000, toPesos: 1_200, period: 'monthly', monthlyExtraCostPesos: 200 },
      ],
    })
    expect(actions.map((a) => a.kind)).toEqual(['cut_unusual_category', 'reduce_ant_expenses', 'review_subscription_increase'])
    expect(actions.map((a) => a.potentialMonthlySavingsPesos)).toEqual([40_000, 20_000, 200])
  })

  it('skips the ants action when there is nothing to report', () => {
    const actions = buildSuggestedActions({ unusual: [], ants: null, subscriptionIncreases: [] })
    expect(actions).toEqual([])
  })
})

function round(n: number): number {
  return Math.round(n * 100) / 100
}

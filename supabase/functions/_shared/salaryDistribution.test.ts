import { describe, expect, it } from 'vitest'
import { suggestSalaryDistribution } from './salaryDistribution.ts'

describe('suggestSalaryDistribution', () => {
  it('splits income with no debt pressure, keeping ahorro above goal commitments', () => {
    const r = suggestSalaryDistribution({
      incomePesos: 1_000_000,
      fixedExpensesPesos: 400_000,
      revolvingCardBalancePesos: 0,
      minimumDebtPaymentsPesos: 50_000,
      goalContributionsPesos: 30_000,
    })
    expect(r.pesos).toEqual({ fijos: 400_000, deuda: 50_000, ahorro: 247_500, libre: 302_500 })
    expect(r.percentages).toEqual({ fijos: 40, deuda: 5, ahorro: 25, libre: 30 })
    expect(r.reasons).toEqual(['no_debt_pressure', 'slack_available_for_savings'])
  })

  it('redirects more of the slack to deuda when there is a high-interest revolving balance', () => {
    const r = suggestSalaryDistribution({
      incomePesos: 1_000_000,
      fixedExpensesPesos: 300_000,
      revolvingCardBalancePesos: 600_000,
      minimumDebtPaymentsPesos: 30_000,
      goalContributionsPesos: 0,
    })
    expect(r.pesos).toEqual({ fijos: 300_000, deuda: 281_250, ahorro: 146_562.5, libre: 272_187.5 })
    expect(r.percentages).toEqual({ fijos: 30, deuda: 28, ahorro: 15, libre: 27 })
    expect(r.reasons).toEqual(['high_interest_revolving_debt', 'slack_available_for_savings'])
  })

  it('never suggests ahorro below already-committed goal contributions when there is room', () => {
    const r = suggestSalaryDistribution({
      incomePesos: 1_000_000,
      fixedExpensesPesos: 850_000,
      revolvingCardBalancePesos: 0,
      minimumDebtPaymentsPesos: 0,
      goalContributionsPesos: 100_000,
    })
    // Remaining after fijos is 150_000; 45% of it (67_500) is below the 100_000 already committed to goals.
    expect(r.pesos.ahorro).toBe(100_000)
    expect(r.pesos.libre).toBe(50_000)
  })

  it('flags insufficient income instead of inventing room to save or spend freely', () => {
    const r = suggestSalaryDistribution({
      incomePesos: 500_000,
      fixedExpensesPesos: 600_000,
      revolvingCardBalancePesos: 0,
      minimumDebtPaymentsPesos: 0,
      goalContributionsPesos: 0,
    })
    expect(r.pesos).toEqual({ fijos: 600_000, deuda: 0, ahorro: 0, libre: 0 })
    expect(r.percentages.libre).toBe(0)
    expect(r.percentages.fijos).toBeGreaterThan(100)
    expect(r.reasons).toEqual(['income_insufficient_for_fixed_and_minimums'])
  })

  it('flags fixed expenses exceeding the baseline share of income', () => {
    const r = suggestSalaryDistribution({
      incomePesos: 1_000_000,
      fixedExpensesPesos: 700_000,
      revolvingCardBalancePesos: 0,
      minimumDebtPaymentsPesos: 0,
      goalContributionsPesos: 0,
    })
    expect(r.reasons).toContain('fixed_expenses_exceed_baseline')
  })
})

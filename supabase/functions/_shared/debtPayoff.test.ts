import { describe, expect, it } from 'vitest'
import {
  creditCardToAmortizableDebt,
  installmentPlanToAmortizableDebt,
  orderDebts,
  simulateDebtPayoff,
  type AmortizableDebt,
} from './debtPayoff.ts'
import type { CreditCardDebt, InstallmentPlanDebt } from './finSnapshot.ts'

describe('creditCardToAmortizableDebt', () => {
  it('derives rate and minimum payment from finConfig defaults', () => {
    const card: CreditCardDebt = {
      accountId: 'card-1',
      accountName: 'Visa',
      balancePesos: 100_000,
      creditLimitPesos: 200_000,
      utilizationPercent: 50,
      dueOn: '2026-12-10',
      minimumPaymentEquivalentPesos: 100_000,
      monthlyInterestCostPesos: null,
    }
    const debt = creditCardToAmortizableDebt(card)
    expect(debt).toEqual({
      id: 'card-1',
      name: 'Visa',
      balancePesos: 100_000,
      monthlyRatePercent: 12.5, // 150 / 12
      minimumPaymentPesos: 20_000, // 100_000 * 0.2
    })
  })

  it('returns null without an outstanding balance', () => {
    const card: CreditCardDebt = {
      accountId: 'card-1',
      accountName: 'Visa',
      balancePesos: 0,
      creditLimitPesos: 200_000,
      utilizationPercent: 0,
      dueOn: null,
      minimumPaymentEquivalentPesos: null,
      monthlyInterestCostPesos: null,
    }
    expect(creditCardToAmortizableDebt(card)).toBeNull()
  })
})

describe('installmentPlanToAmortizableDebt', () => {
  it('always carries a 0 rate and uses the average remaining installment as the minimum', () => {
    const plan: InstallmentPlanDebt = {
      planId: 'plan-1',
      description: 'Heladera',
      installmentsTotal: 6,
      installmentsRemaining: 3,
      remainingBalancePesos: 90_000,
      nextDueOn: '2026-12-10',
      nextInstallmentAmountPesos: 30_000,
      nextInstallmentConfirmed: true,
      confirmedRemainingPesos: 90_000,
      unconfirmedRemainingPesos: 0,
      unconfirmedInstallments: 0,
      monthlyInterestCostPesos: null,
    }
    expect(installmentPlanToAmortizableDebt(plan)).toEqual({
      id: 'plan-1',
      name: 'Heladera',
      balancePesos: 90_000,
      monthlyRatePercent: 0,
      minimumPaymentPesos: 30_000,
    })
  })

  it('returns null without a remaining balance', () => {
    const plan: InstallmentPlanDebt = {
      planId: 'plan-1',
      description: 'Heladera',
      installmentsTotal: 6,
      installmentsRemaining: 0,
      remainingBalancePesos: 0,
      nextDueOn: null,
      nextInstallmentAmountPesos: null,
      nextInstallmentConfirmed: null,
      confirmedRemainingPesos: 0,
      unconfirmedRemainingPesos: 0,
      unconfirmedInstallments: 0,
      monthlyInterestCostPesos: null,
    }
    expect(installmentPlanToAmortizableDebt(plan)).toBeNull()
  })
})

describe('orderDebts', () => {
  const debts: AmortizableDebt[] = [
    { id: 'low-rate-big', name: 'A', balancePesos: 200_000, monthlyRatePercent: 2, minimumPaymentPesos: 10_000 },
    { id: 'high-rate-small', name: 'B', balancePesos: 50_000, monthlyRatePercent: 12, minimumPaymentPesos: 10_000 },
    { id: 'mid-rate-mid', name: 'C', balancePesos: 100_000, monthlyRatePercent: 5, minimumPaymentPesos: 10_000 },
  ]

  it('avalancha orders by highest rate first', () => {
    expect(orderDebts(debts, 'avalanche').map((d) => d.id)).toEqual([
      'high-rate-small',
      'mid-rate-mid',
      'low-rate-big',
    ])
  })

  it('bola de nieve orders by smallest balance first', () => {
    expect(orderDebts(debts, 'snowball').map((d) => d.id)).toEqual([
      'high-rate-small',
      'mid-rate-mid',
      'low-rate-big',
    ])
  })

  it('does not mutate the input array', () => {
    const copy = [...debts]
    orderDebts(debts, 'avalanche')
    expect(debts).toEqual(copy)
  })
})

describe('simulateDebtPayoff', () => {
  it('pays off a single 0%-rate debt in exact installments, extra payments shortening it proportionally', () => {
    const debts: AmortizableDebt[] = [
      { id: 'plan-1', name: 'Heladera', balancePesos: 120_000, monthlyRatePercent: 0, minimumPaymentPesos: 20_000 },
    ]
    const baseline = simulateDebtPayoff(debts, 'avalanche', 0)
    expect(baseline.monthsToPayoff).toBe(6)
    expect(baseline.totalInterestPesos).toBe(0)

    const withExtra = simulateDebtPayoff(debts, 'avalanche', 20_000)
    expect(withExtra.monthsToPayoff).toBe(3)
    expect(withExtra.totalInterestPesos).toBe(0)
    expect(withExtra.monthsSaved).toBe(3)
    expect(withExtra.interestSavedPesos).toBe(0)
  })

  it('computes interest saved for a single interest-bearing debt against the minimum-only baseline', () => {
    const debts: AmortizableDebt[] = [
      { id: 'card-1', name: 'Visa', balancePesos: 100_000, monthlyRatePercent: 10, minimumPaymentPesos: 30_000 },
    ]
    const result = simulateDebtPayoff(debts, 'avalanche', 20_000)
    expect(result.baselineMonthsToPayoff).toBe(5)
    expect(result.baselineTotalInterestPesos).toBe(27_898)
    expect(result.monthsToPayoff).toBe(3)
    expect(result.totalInterestPesos).toBe(17_600)
    expect(result.monthsSaved).toBe(2)
    expect(result.interestSavedPesos).toBe(10_298)
  })

  it('reports null months when a minimum payment never outpaces its own interest', () => {
    const debts: AmortizableDebt[] = [
      { id: 'card-1', name: 'Visa', balancePesos: 100_000, monthlyRatePercent: 10, minimumPaymentPesos: 10_000 },
    ]
    const result = simulateDebtPayoff(debts, 'avalanche', 0)
    expect(result.monthsToPayoff).toBeNull()
    expect(result.baselineMonthsToPayoff).toBeNull()
  })

  it('returns 0 months for an empty debt list', () => {
    const result = simulateDebtPayoff([], 'snowball', 50_000)
    expect(result.monthsToPayoff).toBe(0)
    expect(result.totalInterestPesos).toBe(0)
    expect(result.monthsSaved).toBe(0)
  })
})

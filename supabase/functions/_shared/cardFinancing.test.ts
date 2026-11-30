import { describe, expect, it } from 'vitest'
import { assessPurchaseTiming, minimumPaymentFinancingCost } from './cardFinancing.ts'

describe('minimumPaymentFinancingCost', () => {
  it('matches a hand-computed amortization using finConfig defaults', () => {
    // 150% TNA -> 12.5%/month, 20% minimum payment, same numbers as debtPayoff.test.ts's hand-computed case.
    const result = minimumPaymentFinancingCost({ balancePesos: 100_000, months: 2 })
    // Month 1: interest 12.5% of 100_000 = 12_500 -> 112_500; payment 20% of 112_500 = 22_500 -> 90_000.
    // Month 2: interest 12.5% of 90_000 = 11_250 -> 101_250; payment 20% of 101_250 = 20_250 -> 80_999.99(~81_000)
    expect(result.months).toBe(2)
    expect(result.totalInterestPesos).toBeCloseTo(23_750, 2)
    expect(result.endingBalancePesos).toBeGreaterThan(0)
    expect(result.paidOffWithinMonths).toBe(false)
  })

  it('reports paid off once the balance reaches 0 before the requested horizon', () => {
    const result = minimumPaymentFinancingCost({
      balancePesos: 10_000,
      months: 60,
      referenceTnaPct: 0,
      assumedMinimumPaymentPercent: 1, // pay the whole balance every month -> paid off month 1
    })
    expect(result.paidOffWithinMonths).toBe(true)
    expect(result.endingBalancePesos).toBe(0)
    expect(result.totalInterestPesos).toBe(0)
  })

  it('returns 0 cost for a balance that is already 0', () => {
    const result = minimumPaymentFinancingCost({ balancePesos: 0, months: 12 })
    expect(result.totalInterestPesos).toBe(0)
    expect(result.paidOffWithinMonths).toBe(true)
  })
})

describe('assessPurchaseTiming', () => {
  it('assigns a purchase before the closing day to the current statement', () => {
    const r = assessPurchaseTiming({ closingDay: 10, dueDay: 20, purchaseOn: '2026-11-05' })
    expect(r.statementClosingOn).toBe('2026-11-10')
    expect(r.dueOn).toBe('2026-11-20')
    expect(r.daysUntilDue).toBe(15)
    expect(r.landsOnClosingDay).toBe(false)
    expect(r.extraFloatDaysIfDelayedToNextStatement).toBe(30)
  })

  it('pushes a purchase made after the closing day into the next statement', () => {
    const r = assessPurchaseTiming({ closingDay: 10, dueDay: 20, purchaseOn: '2026-11-15' })
    expect(r.statementClosingOn).toBe('2026-12-10')
    expect(r.dueOn).toBe('2026-12-20')
    expect(r.daysUntilDue).toBe(35)
  })

  it('recognizes a purchase made exactly on the closing day', () => {
    const r = assessPurchaseTiming({ closingDay: 10, dueDay: 20, purchaseOn: '2026-11-10' })
    expect(r.statementClosingOn).toBe('2026-11-10')
    expect(r.landsOnClosingDay).toBe(true)
  })

  it('clamps closing/due days past the end of a short month', () => {
    const r = assessPurchaseTiming({ closingDay: 31, dueDay: 31, purchaseOn: '2026-02-01' })
    expect(r.statementClosingOn).toBe('2026-02-28') // 2026 is not a leap year
  })
})

import { describe, expect, it } from 'vitest'
import { compareInstallmentsToCash } from './installmentsVsCash.ts'

describe('compareInstallmentsToCash', () => {
  it('reports cash as cheaper and an implied monthly rate when installments cost more', () => {
    const r = compareInstallmentsToCash({
      cashPricePesos: 100_000,
      installmentTotalPricePesos: 115_000,
      installmentsCount: 3,
    })
    expect(r.installmentAmountPesos).toBeCloseTo(38_333.33, 1)
    expect(r.surchargePesos).toBe(15_000)
    expect(r.surchargePercent).toBe(15)
    expect(r.cheaperOption).toBe('cash')
    // Hand-verified: ~7.3%/month equates the annuity present value to the cash price.
    expect(r.impliedMonthlyRatePercent).toBeGreaterThan(6.5)
    expect(r.impliedMonthlyRatePercent).toBeLessThan(8)
  })

  it('reports installments as cheaper with a 0 implied rate when the total is lower than cash', () => {
    const r = compareInstallmentsToCash({
      cashPricePesos: 100_000,
      installmentTotalPricePesos: 90_000,
      installmentsCount: 3,
    })
    expect(r.surchargePesos).toBe(-10_000)
    expect(r.cheaperOption).toBe('installments')
    expect(r.impliedMonthlyRatePercent).toBe(0)
  })

  it('reports equal prices as equal with a 0 implied rate', () => {
    const r = compareInstallmentsToCash({
      cashPricePesos: 100_000,
      installmentTotalPricePesos: 100_000,
      installmentsCount: 6,
    })
    expect(r.cheaperOption).toBe('equal')
    expect(r.impliedMonthlyRatePercent).toBe(0)
    expect(r.surchargePesos).toBe(0)
  })

  it('increases the implied rate as the surcharge increases, holding installments fixed', () => {
    const smallSurcharge = compareInstallmentsToCash({
      cashPricePesos: 100_000,
      installmentTotalPricePesos: 105_000,
      installmentsCount: 6,
    })
    const bigSurcharge = compareInstallmentsToCash({
      cashPricePesos: 100_000,
      installmentTotalPricePesos: 130_000,
      installmentsCount: 6,
    })
    expect(bigSurcharge.impliedMonthlyRatePercent).toBeGreaterThan(smallSurcharge.impliedMonthlyRatePercent)
  })
})

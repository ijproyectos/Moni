import { describe, expect, it } from 'vitest'
import { adjustPaydayRiskSensitivity, getPayCycleContext } from './payCycleContext.ts'

describe('getPayCycleContext', () => {
  it('reports the first aguinaldo window as near within the default 10-day lookahead', () => {
    const r = getPayCycleContext({ today: '2026-06-25', lastPaydayOn: null })
    expect(r.aguinaldoWindowNear).toBe(true)
    expect(r.nearAguinaldoHalf).toBe('first')
    expect(r.daysUntilNextAguinaldoDue).toBe(5)
    expect(r.quincena).toBe('second') // day-of-month 25, no payday history to go by
  })

  it('reports the nearest window as not near when it is far off, and falls back to calendar quincena', () => {
    const r = getPayCycleContext({ today: '2026-01-15', lastPaydayOn: '2026-01-01' })
    expect(r.aguinaldoWindowNear).toBe(false)
    expect(r.nearAguinaldoHalf).toBeNull()
    expect(r.daysUntilNextAguinaldoDue).toBe(166)
    expect(r.quincena).toBe('first') // 14 days since the last payday
  })

  it('recognizes today as exactly the second aguinaldo due date', () => {
    const r = getPayCycleContext({ today: '2026-12-18', lastPaydayOn: null })
    expect(r.aguinaldoWindowNear).toBe(true)
    expect(r.nearAguinaldoHalf).toBe('second')
    expect(r.daysUntilNextAguinaldoDue).toBe(0)
  })

  it('wraps around into next year once both of this year\'s windows have passed', () => {
    const r = getPayCycleContext({ today: '2026-12-25', lastPaydayOn: null })
    expect(r.nearAguinaldoHalf).toBeNull()
    expect(r.daysUntilNextAguinaldoDue).toBe(187) // 2026-12-25 -> 2027-06-30
  })

  it('respects a custom windowDays', () => {
    const r = getPayCycleContext({ today: '2026-06-25', lastPaydayOn: null, windowDays: 3 })
    expect(r.aguinaldoWindowNear).toBe(false)
  })

  it('treats exactly 15 days since the last payday as the second quincena', () => {
    const r = getPayCycleContext({ today: '2026-01-16', lastPaydayOn: '2026-01-01' })
    expect(r.quincena).toBe('second')
  })
})

describe('adjustPaydayRiskSensitivity', () => {
  const context = (overrides: Partial<Parameters<typeof adjustPaydayRiskSensitivity>[1]>) => ({
    quincena: 'first' as const,
    aguinaldoWindowNear: false,
    nearAguinaldoHalf: null,
    daysUntilNextAguinaldoDue: 100,
    ...overrides,
  })

  it('de-escalates risk by one step when an aguinaldo window is near', () => {
    const flag = { severity: 'risk' as const, dailyPaceSoFarPesos: 1000, dailyBudgetPesos: 500, projectedShortfallPesos: 5000 }
    const result = adjustPaydayRiskSensitivity(flag, context({ aguinaldoWindowNear: true, nearAguinaldoHalf: 'first' }))
    expect(result.severity).toBe('watch')
  })

  it('de-escalates watch to none when an aguinaldo window is near', () => {
    const flag = { severity: 'watch' as const, dailyPaceSoFarPesos: 1000, dailyBudgetPesos: 900, projectedShortfallPesos: 100 }
    const result = adjustPaydayRiskSensitivity(flag, context({ aguinaldoWindowNear: true }))
    expect(result.severity).toBe('none')
  })

  it('never upgrades none, even near an aguinaldo window', () => {
    const flag = { severity: 'none' as const, dailyPaceSoFarPesos: 0, dailyBudgetPesos: 900, projectedShortfallPesos: 0 }
    const result = adjustPaydayRiskSensitivity(flag, context({ aguinaldoWindowNear: true }))
    expect(result.severity).toBe('none')
  })

  it('escalates watch to risk in the second quincena with no aguinaldo relief in sight', () => {
    const flag = { severity: 'watch' as const, dailyPaceSoFarPesos: 1000, dailyBudgetPesos: 900, projectedShortfallPesos: 100 }
    const result = adjustPaydayRiskSensitivity(flag, context({ quincena: 'second' }))
    expect(result.severity).toBe('risk')
  })

  it('leaves severity unchanged outside of both adjustment conditions', () => {
    const flag = { severity: 'watch' as const, dailyPaceSoFarPesos: 1000, dailyBudgetPesos: 900, projectedShortfallPesos: 100 }
    const result = adjustPaydayRiskSensitivity(flag, context({ quincena: 'first' }))
    expect(result.severity).toBe('watch')
  })
})

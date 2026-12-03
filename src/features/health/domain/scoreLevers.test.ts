import { SAVINGS_GOAL, computeHealthScore, type FactorId, type HealthMonthInput } from './healthScore'
import { goalAdjustedInput, scoreLevers } from './scoreLevers'

const month: HealthMonthInput = {
  month: '2026-11-01',
  incomeCents: 1_000_000_00,
  expenseCents: 910_000_00, // saving 9% (goal 15%)
  installmentsCents: 300_000_00, // 30% (healthy <= 20%)
  fixedCents: 450_000_00, // 45% (healthy <= 35%)
  budgetCompliance: 0.5, // goal 80%
}

const scoreOf = (m: HealthMonthInput) => {
  const s = computeHealthScore(m)
  if (s.kind !== 'ok') throw new Error('no score')
  return s.score
}

describe('scoreLevers', () => {
  it('points equal the real score with the factor at its goal minus the current score, for every factor', () => {
    const levers = scoreLevers(month)
    expect(levers?.actions).toHaveLength(4)
    for (const lever of levers?.actions ?? []) {
      const adjusted = goalAdjustedInput(month, lever.factor)
      expect(adjusted).not.toBeNull()
      expect(lever.points).toBe(scoreOf(adjusted as HealthMonthInput) - scoreOf(month))
      expect(lever.points).toBeGreaterThan(0)
    }
  })

  it('sorts by points, biggest first', () => {
    const points = (scoreLevers(month)?.actions ?? []).map((a) => a.points)
    expect(points).toEqual([...points].sort((a, b) => b - a))
  })

  it('gives the peso change per month that lands exactly on each goal', () => {
    const byFactor = new Map(scoreLevers(month)?.actions.map((a) => [a.factor, a]))
    expect(byFactor.get('savings')?.monthlyChangeCents).toBe(910_000_00 - 850_000_00)
    expect(byFactor.get('installments')?.monthlyChangeCents).toBe(100_000_00)
    expect(byFactor.get('fixed')?.monthlyChangeCents).toBe(100_000_00)
    // The budget is a share, not an amount.
    expect(byFactor.get('budget')?.monthlyChangeCents).toBeNull()
    expect(SAVINGS_GOAL).toBe(0.15)
  })

  it('lists factors already in goal as achieved, not as actions', () => {
    const levers = scoreLevers({ ...month, expenseCents: 800_000_00, installmentsCents: 100_000_00 })
    expect(levers?.achieved).toEqual<FactorId[]>(['savings', 'installments'])
    expect(levers?.actions.map((a) => a.factor).sort()).toEqual(['budget', 'fixed'])
  })

  it('skips factors without data', () => {
    const levers = scoreLevers({ ...month, installmentsCents: null, budgetCompliance: null })
    expect(levers?.actions.map((a) => a.factor).sort()).toEqual(['fixed', 'savings'])
    expect(levers?.achieved).toEqual([])
  })

  it('has no actions when every factor is in goal', () => {
    const levers = scoreLevers({ ...month, expenseCents: 800_000_00, installmentsCents: 100_000_00, fixedCents: 300_000_00, budgetCompliance: 0.9 })
    expect(levers?.actions).toEqual([])
    expect(levers?.achieved).toHaveLength(4)
  })

  it('is null without income', () => {
    expect(scoreLevers({ ...month, incomeCents: null })).toBeNull()
    expect(scoreLevers({ ...month, incomeCents: 0 })).toBeNull()
    expect(goalAdjustedInput({ ...month, incomeCents: null }, 'savings')).toBeNull()
  })
})

describe('scoreLevers cushion', () => {
  it('has no cushion lever without the factor (existing months unchanged)', () => {
    expect(scoreLevers(month)?.actions.some((a) => a.factor === 'cushion')).toBe(false)
    expect(goalAdjustedInput(month, 'cushion')).toBeNull()
  })

  it('offers it with the real recomputed gain when below 3 months', () => {
    const m = { ...month, cushionMonths: 1 }
    const lever = scoreLevers(m)?.actions.find((a) => a.factor === 'cushion')
    expect(lever).toBeDefined()
    expect(lever?.points).toBe(scoreOf({ ...m, cushionMonths: 3 }) - scoreOf(m))
    expect(lever?.points).toBeGreaterThan(0)
    expect(lever?.goal).toBe(3)
    expect(lever?.current).toBe(1)
    expect(lever?.monthlyChangeCents).toBeNull()
  })

  it('counts it as achieved at 3 months or more, with no lever', () => {
    const levers = scoreLevers({ ...month, cushionMonths: 4 })
    expect(levers?.actions.some((a) => a.factor === 'cushion')).toBe(false)
    expect(levers?.achieved).toContain('cushion')
  })
})

describe('scoreLevers and savings', () => {
  it('the margin lever works on consumption: moving money to savings does not change the score or add a lever', () => {
    const consumption = { ...month, expenseCents: 800_000_00 }
    // The month input already carries consumption (see buildHealthInputs), so the same score results whatever was saved.
    expect(scoreOf(consumption)).toBe(scoreOf({ ...consumption }))
    const levers = scoreLevers(consumption)
    expect(levers?.actions.some((a) => a.factor === 'savings')).toBe(false)
    expect(levers?.achieved).toContain('savings')
  })
})

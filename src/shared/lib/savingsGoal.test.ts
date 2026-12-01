import { SAVINGS_GOAL_PERCENT as fromStats } from '@/features/dashboard/domain/stats'
import { SAVINGS_GOAL as fromHealth } from '@/features/health/domain/healthScore'
import { SAVINGS_GOAL, SAVINGS_GOAL_PERCENT } from './savingsGoal'

describe('savings goal', () => {
  it('has a single definition that both features read', () => {
    expect(fromHealth).toBe(SAVINGS_GOAL)
    expect(fromStats).toBe(SAVINGS_GOAL_PERCENT)
    expect(SAVINGS_GOAL_PERCENT).toBe(Math.round(SAVINGS_GOAL * 100))
  })
})

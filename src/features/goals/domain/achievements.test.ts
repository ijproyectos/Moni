import type { AhorroEntry } from '@/features/ahorros/domain/ahorros'
import type { BudgetStatus } from '@/features/budgets/domain/budget'
import {
  CUSHION_LEVELS,
  MIN_GOAL_TARGET_CENTS,
  MIN_MOVEMENT_CENTS,
  STREAK_DAYS,
  closedMonthsOf,
  computeAchievements,
  netSavedByMonth,
  recordingDays,
  streaks,
  unlockedCount,
  type AchievementSources,
} from './achievements'

const TODAY = '2026-12-02'
const tx = (occurredOn: string, over: Record<string, unknown> = {}) => ({
  kind: 'expense' as const,
  amountCents: 2_000_00,
  occurredOn,
  status: 'posted' as const,
  voidedAt: null,
  ...over,
})
const base = (over: Partial<AchievementSources> = {}): AchievementSources => ({
  today: TODAY,
  transactions: [],
  closedMonths: [],
  closedBudgets: [],
  ahorroEntries: [],
  goalMovements: [],
  goals: [],
  goalAchievements: [],
  ...over,
})
const get = (s: AchievementSources, key: string) => {
  const a = computeAchievements(s).find((x) => x.key === key)
  if (!a) throw new Error(key)
  return a
}
const entry = (over: Partial<AhorroEntry> = {}): AhorroEntry => ({
  id: 'e',
  currency: 'ARS',
  kind: 'deposit',
  amountCents: 5_000_00,
  occurredOn: '2026-10-05',
  note: null,
  accountId: null,
  status: 'posted',
  createdAt: '2026-10-05T10:00:00Z',
  ...over,
})
const budget = (state: 'ok' | 'over', spentCents = 100_00): BudgetStatus =>
  ({ budgetId: 'b', categoryId: 'c', name: 'n', color: '', icon: '', amountCents: 1_000_00, spentCents, remainingCents: 0, percent: 0, state }) as BudgetStatus

describe('computeAchievements', () => {
  it('has nine achievements, all locked and without progress for a person with no data', () => {
    const list = computeAchievements(base())
    expect(list).toHaveLength(9)
    expect(new Set(list.map((a) => a.key)).size).toBe(9)
    expect(unlockedCount(list)).toBe(0)
    for (const a of list) {
      expect(a.status === 'locked' || a.progress === '0 de 3 meses' || a.progress === '0 de 7 días').toBe(true)
      expect(a.requirement.length).toBeGreaterThan(10)
    }
  })

  it('first expense: ignores voided, scheduled, income and junk amounts', () => {
    const junk = [
      tx('2026-12-01', { status: 'voided' }),
      tx('2026-12-01', { voidedAt: '2026-12-01T00:00:00Z' }),
      tx('2026-12-01', { status: 'scheduled' }),
      tx('2026-12-01', { kind: 'income' }),
      tx('2026-12-01', { amountCents: MIN_MOVEMENT_CENTS - 1 }),
    ]
    expect(get(base({ transactions: junk }), 'primer-gasto').status).toBe('locked')
    expect(get(base({ transactions: [tx('2026-12-01')] }), 'primer-gasto').status).toBe('unlocked')
  })
})

describe('recording streak', () => {
  const days = (n: number, end = TODAY) =>
    Array.from({ length: n }, (_, i) => {
      const d = new Date(`${end}T00:00:00Z`)
      d.setUTCDate(d.getUTCDate() - i)
      return tx(d.toISOString().slice(0, 10))
    })

  it('counts consecutive days, alive if it ends today or yesterday', () => {
    expect(streaks(['2026-12-01', '2026-12-02'], TODAY)).toEqual({ best: 2, current: 2 })
    expect(streaks(['2026-11-29', '2026-11-30', '2026-12-01'], TODAY)).toEqual({ best: 3, current: 3 })
    expect(streaks(['2026-11-20', '2026-11-21'], TODAY)).toEqual({ best: 2, current: 0 })
    expect(streaks([], TODAY)).toEqual({ best: 0, current: 0 })
  })

  it('crosses month and year boundaries', () => {
    expect(streaks(['2026-12-31', '2027-01-01'], '2027-01-01').best).toBe(2)
  })

  it('unlocks at the target and keeps the best streak afterwards', () => {
    expect(get(base({ transactions: days(STREAK_DAYS) }), 'racha-de-registro').status).toBe('unlocked')
    const old = days(STREAK_DAYS, '2026-10-20')
    const a = get(base({ transactions: old }), 'racha-de-registro')
    expect(a.status).toBe('unlocked')
    expect(a.progress).toBe(`${STREAK_DAYS} de ${STREAK_DAYS} días`)
  })

  it('shows the real current streak while in progress', () => {
    const a = get(base({ transactions: days(3) }), 'racha-de-registro')
    expect(a.status).toBe('in-progress')
    expect(a.progress).toBe('3 de 7 días')
  })

  it('does not count voided, scheduled, junk or future-dated days; two movements in a day are one day', () => {
    const list = [
      tx('2026-12-02'),
      tx('2026-12-02'),
      tx('2026-12-01', { status: 'voided' }),
      tx('2026-12-03'),
      tx('2026-11-30', { amountCents: 100 }),
    ]
    expect(recordingDays(base({ transactions: list }))).toEqual(['2026-12-02'])
  })
})

describe('mes con margen', () => {
  const month = (m: string, income: number, expense: number) => ({ month: m, incomeCents: income, expenseCents: expense })
  it('unlocks with a closed month with real figures and at least the minimum margin', () => {
    const a = get(base({ closedMonths: [month('2026-11-01', 1_000_000_00, 800_000_00)] }), 'mes-con-margen')
    expect(a.status).toBe('unlocked')
    expect(a.detail).toContain('noviembre de 2026')
    expect(a.detail).toContain('$200.000')
  })
  it('stays locked for a negative or tiny margin, or income-only / tiny months', () => {
    for (const m of [
      month('2026-11-01', 1_000_000_00, 1_100_000_00),
      month('2026-11-01', 1_000_000_00, 990_000_00),
      month('2026-11-01', 1_000_000_00, 0),
      month('2026-11-01', 5_000_00, 1_000_00),
    ]) {
      expect(get(base({ closedMonths: [m] }), 'mes-con-margen').status).toBe('locked')
    }
  })
})

describe('presupuestos al día', () => {
  it('unlocks when a closed month has enough budgets, all with spending, none over', () => {
    const s = base({ closedBudgets: [{ month: '2026-11-01', budgets: [budget('ok'), budget('ok')] }] })
    expect(get(s, 'presupuestos-al-dia').status).toBe('unlocked')
  })
  it('does not unlock with a single budget, a budget without spending, or one over the limit', () => {
    for (const budgets of [[budget('ok')], [budget('ok'), budget('ok', 0)], [budget('ok'), budget('over')]]) {
      expect(get(base({ closedBudgets: [{ month: '2026-11-01', budgets }] }), 'presupuestos-al-dia').status).not.toBe('unlocked')
    }
  })
  it('shows honest progress "1 de 2"', () => {
    const a = get(base({ closedBudgets: [{ month: '2026-11-01', budgets: [budget('ok'), budget('over')] }] }), 'presupuestos-al-dia')
    expect(a.progress).toBe('1 de 2 presupuestos')
    expect(a.status).toBe('in-progress')
  })
})

describe('savings', () => {
  it('first saving ignores voided, USD, withdrawals, opening balance and tiny deposits', () => {
    const none = [
      entry({ status: 'voided' }),
      entry({ currency: 'USD' }),
      entry({ kind: 'withdrawal' }),
      entry({ kind: 'opening' }),
      entry({ amountCents: 100 }),
    ]
    expect(get(base({ ahorroEntries: none }), 'primer-ahorro').status).toBe('locked')
    expect(get(base({ ahorroEntries: [entry()] }), 'primer-ahorro').status).toBe('unlocked')
  })
  it('first saving also counts a goal deposit', () => {
    const goalMovements = [{ id: 'm', goalId: 'g', kind: 'deposit' as const, amountCents: 5_000_00, occurredOn: '2026-10-01', note: null, status: 'posted' as const }]
    expect(get(base({ goalMovements }), 'primer-ahorro').status).toBe('unlocked')
  })
  it('net saved per month subtracts withdrawals, so deposit-and-withdraw does not count', () => {
    const net = netSavedByMonth([entry(), entry({ kind: 'withdrawal' })], [])
    expect(net.get('2026-10')).toBe(0)
    const a = get(base({ ahorroEntries: [entry(), entry({ kind: 'withdrawal' })] }), 'habito-de-ahorro')
    expect(a.progress).toBe('0 de 3 meses')
  })
  it('habit unlocks with three different months, on the month boundary too', () => {
    const entries = [entry({ occurredOn: '2026-09-30' }), entry({ occurredOn: '2026-10-01' }), entry({ occurredOn: '2026-11-15' })]
    expect(get(base({ ahorroEntries: entries }), 'habito-de-ahorro').status).toBe('unlocked')
    expect(get(base({ ahorroEntries: entries.slice(0, 2) }), 'habito-de-ahorro').progress).toBe('2 de 3 meses')
  })
})

describe('cushion', () => {
  const months = [
    { month: '2026-10-01', incomeCents: 0, expenseCents: 100_000_00 },
    { month: '2026-11-01', incomeCents: 0, expenseCents: 100_000_00 },
  ]
  it('needs two closed months with spending and savings records', () => {
    expect(get(base({ ahorroEntries: [entry({ amountCents: 500_000_00 })] }), 'colchon-1-mes').status).toBe('locked')
    expect(get(base({ closedMonths: months }), 'colchon-1-mes').detail).toContain('ahorros')
  })
  it('1 month unlocked, 3 months in progress with the real figures', () => {
    const s = base({ closedMonths: months, ahorroEntries: [entry({ amountCents: 150_000_00 })] })
    expect(get(s, 'colchon-1-mes').status).toBe('unlocked')
    const three = get(s, 'colchon-3-meses')
    expect(three.status).toBe('in-progress')
    expect(three.progress).toBe('1,5 de 3 meses')
    expect(three.detail).toContain('$150.000')
    expect(three.detail).toContain('$100.000')
    expect(CUSHION_LEVELS).toEqual([1, 3])
  })
  it('voided deposits do not count', () => {
    const s = base({ closedMonths: months, ahorroEntries: [entry({ amountCents: 500_000_00, status: 'voided' })] })
    expect(get(s, 'colchon-1-mes').status).toBe('locked')
  })
})

describe('meta cumplida', () => {
  it('unlocks with a reached goal of enough size only', () => {
    expect(get(base({ goalAchievements: [{ targetCents: MIN_GOAL_TARGET_CENTS - 1 }] }), 'meta-cumplida').status).toBe('locked')
    expect(get(base({ goalAchievements: [{ targetCents: MIN_GOAL_TARGET_CENTS }] }), 'meta-cumplida').status).toBe('unlocked')
  })
  it('shows real progress of the most advanced active goal', () => {
    const goals = [
      { name: 'Viaje', targetCents: 100_000_00, reservedCents: 25_000_00, status: 'active' as const },
      { name: 'Auto', targetCents: 100_000_00, reservedCents: 60_000_00, status: 'active' as const },
      { name: 'Chica', targetCents: 100_00, reservedCents: 100_00, status: 'active' as const },
    ]
    const a = get(base({ goals }), 'meta-cumplida')
    expect(a.status).toBe('in-progress')
    expect(a.progress).toBe('$60.000 de $100.000')
    expect(a.detail).toContain('Auto')
  })
})

describe('closedMonthsOf', () => {
  it('excludes the current month', () => {
    expect(closedMonthsOf(['2026-11-01', '2026-12-01'], '2026-12-31')).toEqual(['2026-11-01'])
  })
})

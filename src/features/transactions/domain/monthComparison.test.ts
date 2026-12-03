import { compareMonths, compareMonthsFromDaily } from './monthComparison'
import { makeTransaction } from './testing'

const tx = (occurredOn: string, amountCents: number, extra = {}) =>
  makeTransaction({ id: `${occurredOn}-${amountCents}`, occurredOn, amountCents, ...extra })

describe('compareMonths', () => {
  const today = '2026-11-10'

  it('compares the month in progress with the previous one up to the same day', () => {
    const result = compareMonths(
      [
        tx('2026-11-03', 100_000),
        tx('2026-11-10', 50_000),
        tx('2026-10-05', 120_000),
        tx('2026-10-10', 80_000),
        // After day 10 of the previous month: left out of the fair comparison.
        tx('2026-10-20', 900_000),
      ],
      'expense',
      '2026-11-01',
      today,
    )
    expect(result.currentCents).toBe(150_000)
    expect(result.previousCents).toBe(200_000)
    expect(result.deltaPct).toBe(-25)
  })

  it('has no percentage when the previous month has nothing', () => {
    const result = compareMonths([tx('2026-11-02', 10_000)], 'expense', '2026-11-01', today)
    expect(result.previousCents).toBe(0)
    expect(result.deltaPct).toBeNull()
  })

  it('ignores income, voided rows and future days of the month in progress', () => {
    const result = compareMonths(
      [
        tx('2026-11-02', 10_000, { kind: 'income' }),
        tx('2026-11-02', 20_000, { status: 'voided' }),
        tx('2026-11-25', 30_000),
        tx('2026-11-04', 5_000),
      ],
      'expense',
      '2026-11-01',
      today,
    )
    expect(result.currentCents).toBe(5_000)
  })

  it('compares a finished month whole', () => {
    const result = compareMonths(
      [tx('2026-10-31', 100_000), tx('2026-09-30', 50_000)],
      'expense',
      '2026-10-01',
      today,
    )
    expect(result.currentCents).toBe(100_000)
    expect(result.previousCents).toBe(50_000)
    expect(result.deltaPct).toBe(100)
  })

  describe('with a category', () => {
    const FOOD = 'cat-food'
    const RENT = 'cat-rent'
    const rows = [
      tx('2026-11-03', 100_000, { categoryId: FOOD }),
      tx('2026-11-04', 700_000, { categoryId: RENT }),
      tx('2026-10-05', 200_000, { categoryId: FOOD }),
      tx('2026-10-06', 900_000, { categoryId: RENT }),
      tx('2026-11-05', 40_000, { kind: 'income', categoryId: FOOD }),
      tx('2026-10-05', 80_000, { kind: 'income', categoryId: FOOD }),
    ]

    it('sums both months for that category only', () => {
      const result = compareMonths(rows, 'expense', '2026-11-01', today, FOOD)
      expect(result.currentCents).toBe(100_000)
      expect(result.previousCents).toBe(200_000)
      expect(result.deltaPct).toBe(-50)
    })

    it('matches the unfiltered result when no category is given', () => {
      const all = compareMonths(rows, 'expense', '2026-11-01', today)
      expect(all.currentCents).toBe(800_000)
      expect(all.previousCents).toBe(1_100_000)
      expect(compareMonths(rows, 'expense', '2026-11-01', today, null)).toEqual(all)
    })

    it('is zero in both months for a category without movements, with no percentage', () => {
      const result = compareMonths(rows, 'expense', '2026-11-01', today, 'cat-empty')
      expect(result.currentCents).toBe(0)
      expect(result.previousCents).toBe(0)
      expect(result.deltaPct).toBeNull()
    })

    it('respects the kind: income of the same category is separate from its expenses', () => {
      const income = compareMonths(rows, 'income', '2026-11-01', today, FOOD)
      expect(income.currentCents).toBe(40_000)
      expect(income.previousCents).toBe(80_000)
      expect(income.deltaPct).toBe(-50)
    })

    it('keeps the day cut for the month in progress', () => {
      const result = compareMonths(
        [tx('2026-11-25', 5_000, { categoryId: FOOD }), tx('2026-10-25', 9_000, { categoryId: FOOD })],
        'expense',
        '2026-11-01',
        today,
        FOOD,
      )
      expect(result.currentCents).toBe(0)
      expect(result.previousCents).toBe(0)
    })
  })
})

describe('compareMonthsFromDaily', () => {
  const d = (day: string, expenseCents: number) => ({ day, expenseCents, incomeCents: 0 })

  it('adds up the daily totals (shares included) up to the same day of the month in progress', () => {
    const result = compareMonthsFromDaily(
      [d('2026-11-03', 10_000), d('2026-11-09', 2_000), d('2026-11-20', 99_000)],
      [d('2026-10-05', 4_000), d('2026-10-12', 7_000)],
      '2026-11-01',
      '2026-11-10',
    )
    expect(result.currentCents).toBe(12_000)
    expect(result.previousCents).toBe(4_000)
    expect(result.deltaPct).toBe(200)
    expect(result.includesGroupShare).toBe(true)
  })

  it('compares a finished month whole and gives no percentage without a previous month', () => {
    const result = compareMonthsFromDaily([d('2026-10-30', 5_000)], [], '2026-10-01', '2026-11-10')
    expect(result.currentCents).toBe(5_000)
    expect(result.previousCents).toBe(0)
    expect(result.deltaPct).toBeNull()
  })
})

describe('compareMonths with savings', () => {
  it('counts savings_out as spending (like Home) and never savings_in as income', () => {
    const rows = [
      tx('2026-11-03', 1000),
      tx('2026-11-04', 4000, { kind: 'savings_out', categoryId: null }),
      tx('2026-11-05', 9000, { kind: 'savings_in', categoryId: null }),
    ]
    expect(compareMonths(rows, 'expense', '2026-11-01', '2026-11-10').currentCents).toBe(5000)
    expect(compareMonths(rows, 'income', '2026-11-01', '2026-11-10').currentCents).toBe(0)
  })
})

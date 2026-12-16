import {
  monthlyAmountCents,
  monthlyEstimateCents,
  parseFixedExpenseOverview,
  periodRhythm,
  PERIOD_LABELS,
  upcomingDues,
} from './fixedExpense'
import { monthDebits } from './monthDebits'
import { makeExpense, makeOverview } from './testing'

// 2027-01-04 is a Monday.
const weekly = makeExpense({ id: 'w', name: 'Cuidadora', period: 'weekly', amountCents: 10_000_00, nextDueOn: '2027-01-11' })

describe('weekly fixed expenses: estimates and labels', () => {
  it('labels and rhythm', () => {
    expect(PERIOD_LABELS.weekly).toBe('Semanal')
    expect(periodRhythm('weekly')).toBe('por semana')
    expect(periodRhythm('monthly')).toBe('por mes')
    expect(periodRhythm('bimonthly')).toBe('cada dos meses')
    expect(periodRhythm('yearly')).toBe('por año')
  })

  it('a weekly expense costs amount x 52 / 12 per month; the others are unchanged', () => {
    expect(monthlyAmountCents(weekly)).toBe(4_333_333)
    expect(monthlyEstimateCents([weekly])).toBe(4_333_300) // whole pesos
    const mixed = [
      weekly,
      makeExpense({ id: 'm', amountCents: 30_000_00 }),
      makeExpense({ id: 'b', period: 'bimonthly', amountCents: 10_000_00 }),
      makeExpense({ id: 'y', period: 'yearly', amountCents: 120_000_00 }),
      makeExpense({ id: 'p', period: 'weekly', status: 'paused' }),
    ]
    expect(monthlyEstimateCents(mixed)).toBe(Math.round((4_333_333.33 + 30_000_00 + 5_000_00 + 10_000_00) / 100) * 100)
  })

  it('parses weekly from the overview', () => {
    const overview = parseFixedExpenseOverview({
      today: '2027-01-05',
      expenses: [
        {
          id: 'w',
          kind_id: 'custom',
          name: 'Cuidadora',
          amount: 10000,
          period: 'weekly',
          next_due_on: '2027-01-11',
          account_id: 'a',
          account_name: 'Galicia',
          account_kind: 'bank',
          category_id: 'c',
          remind: true,
          status: 'active',
        },
      ],
      occurrences: [],
      payments: [],
    })
    expect(overview.expenses[0]?.period).toBe('weekly')
  })
})

describe('weekly due dates inside a period', () => {
  it('lists every weekly date up to the horizon and one date for the other frequencies', () => {
    const monthly = makeExpense({ id: 'm', name: 'Luz', nextDueOn: '2027-01-20' })
    const dues = upcomingDues([weekly, monthly], '2027-01-31')
    expect(dues.map((d) => `${d.expense.name} ${d.date}`).sort()).toEqual([
      'Cuidadora 2027-01-11',
      'Cuidadora 2027-01-18',
      'Cuidadora 2027-01-25',
      'Luz 2027-01-20',
    ])
  })

  it('keeps the next date alone when it is already past the horizon', () => {
    expect(upcomingDues([weekly], '2027-01-05').map((d) => d.date)).toEqual(['2027-01-11'])
  })

  it('month debits count the real occurrences left in the month (4 or 5)', () => {
    // Today Tuesday 2027-01-05, next due Monday the 11th: 11, 18 and 25 are still to come (the 4th is already a bill).
    const result = monthDebits(makeOverview({ today: '2027-01-05', expenses: [weekly] }))
    expect(result.rows.map((r) => r.date)).toEqual(['2027-01-11', '2027-01-18', '2027-01-25'])
    expect(new Set(result.rows.map((r) => r.key)).size).toBe(3)
    expect(result.pendingCents).toBe(30_000_00)
    expect(result.later).toEqual([])
  })

  it('a weekly expense whose next date is next month goes to "later" once', () => {
    const result = monthDebits(makeOverview({ today: '2027-01-27', expenses: [{ ...weekly, nextDueOn: '2027-02-01' }] }))
    expect(result.rows).toEqual([])
    expect(result.later.map((e) => e.name)).toEqual(['Cuidadora'])
  })

  it('the other frequencies keep their single row and key', () => {
    const luz = makeExpense({ id: 'luz', nextDueOn: '2027-01-20' })
    const result = monthDebits(makeOverview({ today: '2027-01-05', expenses: [luz] }))
    expect(result.rows.map((r) => r.key)).toEqual(['upcoming-luz'])
  })
})

import { compareWithPreviousMonth, spentByDay } from './monthComparison'

const day = (d: string, expenseCents: number) => ({ day: d, expenseCents, incomeCents: 0 })
const nov = [day('2026-11-02', 100_00), day('2026-11-10', 100_00), day('2026-11-20', 800_00)]
const compare = (currentCents: number, previousDaily: typeof nov | undefined, dayOfMonth = 15) =>
  compareWithPreviousMonth({ currentCents, previousMonth: '2026-11-01', previousDaily, dayOfMonth })

describe('compareWithPreviousMonth', () => {
  it('adds the previous month only up to the same day', () => {
    expect(spentByDay(nov, '2026-11-01', 15)).toBe(200_00)
    expect(spentByDay(nov, '2026-11-01', 31)).toBe(1000_00)
  })

  it('reports more spending, rounded to a whole percent', () => {
    expect(compare(224_00, nov)).toEqual({ percent: 12, direction: 'more' })
    expect(compare(300_00, nov)).toEqual({ percent: 50, direction: 'more' })
  })

  it('reports less spending', () => {
    expect(compare(184_00, nov)).toEqual({ percent: 8, direction: 'less' })
  })

  it('reports the same when it rounds to zero', () => {
    expect(compare(200_00, nov)).toEqual({ percent: 0, direction: 'same' })
    expect(compare(200_90, nov)).toEqual({ percent: 0, direction: 'same' })
  })

  it('is null without previous data or when the previous was zero', () => {
    expect(compare(100_00, undefined)).toBeNull()
    expect(compare(100_00, [])).toBeNull()
    expect(compare(100_00, [day('2026-11-20', 500_00)])).toBeNull()
  })
})

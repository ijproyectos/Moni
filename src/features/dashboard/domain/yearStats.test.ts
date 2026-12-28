import { joinNames, percentVsAverage, yearStats } from './yearStats'

const m = (month: string, cents: number) => ({ month, cents })

describe('yearStats', () => {
  it('new user with no data: no average, no comparison, a defined scale', () => {
    const s = yearStats([m('2026-12-01', 0)], '2026-12-01')
    expect(s).toMatchObject({ totalCents: 0, averageCents: null, canCompare: false, scaleCents: 1 })
    expect(s.top).toEqual([])
  })

  it('only the month in progress: counts in the total, not in the average', () => {
    const s = yearStats([m('2026-01-01', 500)], '2026-01-01')
    expect(s.totalCents).toBe(500)
    expect(s.averageCents).toBeNull()
    expect(s.canCompare).toBe(false)
  })

  it('one closed month: it is the average but there is nothing to compare', () => {
    const s = yearStats([m('2026-01-01', 1000), m('2026-02-01', 300)], '2026-02-01')
    expect(s.averageCents).toBe(1000)
    expect(s.canCompare).toBe(false)
    expect(s.top.map((x) => x.month)).toEqual(['2026-01-01'])
  })

  it('the average ignores the month in progress and months without spending', () => {
    const s = yearStats(
      [m('2026-01-01', 0), m('2026-02-01', 1000), m('2026-03-01', 3000), m('2026-04-01', 99_999)],
      '2026-04-01',
    )
    expect(s.averageCents).toBe(2000)
    expect(s.totalCents).toBe(103_999)
    expect(s.scaleCents).toBe(99_999)
    expect(s.canCompare).toBe(true)
    expect(s.top.map((x) => x.month)).toEqual(['2026-03-01'])
    expect(s.lightest.map((x) => x.month)).toEqual(['2026-02-01'])
  })

  it('ties keep every tied month; all-equal months cannot be compared', () => {
    const tied = yearStats([m('2026-01-01', 500), m('2026-02-01', 900), m('2026-03-01', 900), m('2026-04-01', 0)], '2026-04-01')
    expect(tied.top.map((x) => x.month)).toEqual(['2026-02-01', '2026-03-01'])
    expect(tied.canCompare).toBe(true)
    const same = yearStats([m('2026-01-01', 700), m('2026-02-01', 700), m('2026-03-01', 0)], '2026-03-01')
    expect(same.canCompare).toBe(false)
  })

  it('handles large amounts without losing precision', () => {
    const s = yearStats([m('2026-01-01', 9_000_000_000_00), m('2026-02-01', 1_000_000_000_00), m('2026-03-01', 0)], '2026-03-01')
    expect(s.averageCents).toBe(5_000_000_000_00)
  })
})

describe('percentVsAverage / joinNames', () => {
  it('is null without an average and rounds otherwise', () => {
    expect(percentVsAverage(100, null)).toBeNull()
    expect(percentVsAverage(100, 0)).toBeNull()
    expect(percentVsAverage(1500, 1000)).toBe(50)
    expect(percentVsAverage(500, 1000)).toBe(-50)
  })
  it('joins names in Spanish', () => {
    expect(joinNames([])).toBe('')
    expect(joinNames(['marzo'])).toBe('marzo')
    expect(joinNames(['marzo', 'mayo'])).toBe('marzo y mayo')
    expect(joinNames(['marzo', 'mayo', 'julio'])).toBe('marzo, mayo y julio')
  })
})

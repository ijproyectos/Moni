import type { CategorySlice } from './monthSummary'
import { barScale, expenseDelta, rankCategories, lastMonths, mergeCategories, OTHER_ID } from './stats'

const slice = (id: string, amountCents: number): CategorySlice => ({
  categoryId: id,
  name: id,
  color: '#123456',
  icon: 'x',
  amountCents,
  percent: 0,
})

describe('rankCategories', () => {
  it('keeps the top 5 and folds the rest into "Otras N", exposing the members', () => {
    const result = rankCategories([
      slice('a', 320),
      slice('b', 180),
      slice('c', 140),
      slice('d', 100),
      slice('e', 95),
      slice('f', 80),
      slice('g', 90),
    ])
    expect(result.top.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(result.rest.map((r) => r.name)).toEqual(['g', 'f'])
    expect(result.others).toMatchObject({ id: OTHER_ID, name: 'Otras 2', amountCents: 170, color: null })
    expect(result.others?.percent).toBeCloseTo(170 / 10.05)
    const all = [...result.top, ...result.rest]
    expect(all.reduce((s, r) => s + r.percent, 0)).toBeCloseTo(100)
  })

  it('shows all categories when there is only one beyond the top 5', () => {
    const result = rankCategories([1, 2, 3, 4, 5, 6].map((n) => slice(`c${n}`, n * 10)))
    expect(result.top).toHaveLength(6)
    expect(result.others).toBeNull()
    expect(result.rest).toEqual([])
  })

  it('ignores zero amounts and is empty without spending', () => {
    expect(rankCategories([slice('a', 0)]).top).toEqual([])
    expect(rankCategories([]).others).toBeNull()
  })
})

describe('lastMonths', () => {
  it('lists consecutive months ending at the latest, crossing the year', () => {
    expect(lastMonths('2026-02-01', 4)).toEqual(['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01'])
  })
})

describe('expenseDelta', () => {
  it('rounds the percentage change vs the previous period', () => {
    expect(expenseDelta(1_100_00, 1_000_00)).toBe(10)
    expect(expenseDelta(800_00, 1_000_00)).toBe(-20)
    expect(expenseDelta(1_000_00, 1_000_00)).toBe(0)
  })

  it('is null without a previous period to compare against', () => {
    expect(expenseDelta(1_000_00, null)).toBeNull()
    expect(expenseDelta(1_000_00, 0)).toBeNull()
  })
})

describe('barScale', () => {
  it('scales both series to the biggest value', () => {
    expect(
      barScale([
        { month: 'a', incomeCents: 200, expenseCents: 100 },
        { month: 'b', incomeCents: 100, expenseCents: 50 },
      ]),
    ).toEqual([
      { expense: 0.5, income: 1 },
      { expense: 0.25, income: 0.5 },
    ])
  })
})

describe('mergeCategories', () => {
  it('adds the same category across months and recomputes shares', () => {
    const merged = mergeCategories([
      [slice('a', 100), slice('b', 50)],
      [slice('a', 100), slice('c', 50)],
    ])
    expect(merged.map((m) => [m.categoryId, m.amountCents])).toEqual([
      ['a', 200],
      ['b', 50],
      ['c', 50],
    ])
    expect(merged[0]?.percent).toBeCloseTo(66.67, 1)
    expect(mergeCategories([])).toEqual([])
  })
})

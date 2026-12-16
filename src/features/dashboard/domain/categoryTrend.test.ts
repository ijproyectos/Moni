import { categoryTrend, categoryTrends } from './categoryTrend'

const slice = (categoryId: string, amountCents: number) => ({
  categoryId,
  name: categoryId,
  color: '#000',
  icon: 'Users',
  amountCents,
  percent: 0,
})

describe('categoryTrend', () => {
  it('is positive when spending grew and negative when it fell', () => {
    expect(categoryTrend(120, 100)).toBe(20)
    expect(categoryTrend(92, 100)).toBe(-8)
  })
  it('is null without previous data or when nothing changed', () => {
    expect(categoryTrend(100, null)).toBeNull()
    expect(categoryTrend(100, undefined)).toBeNull()
    expect(categoryTrend(100, 0)).toBeNull()
    expect(categoryTrend(100, 100)).toBeNull()
    expect(categoryTrend(1001, 1000)).toBeNull()
  })
})

describe('categoryTrends', () => {
  it('matches categories by id and skips the unknown ones', () => {
    const map = categoryTrends(
      [slice('a', 120), slice('b', 50), slice('c', 10)],
      [slice('a', 100), slice('b', 100)],
    )
    expect(map.get('a')).toBe(20)
    expect(map.get('b')).toBe(-50)
    expect(map.has('c')).toBe(false)
  })
  it('is empty without a previous month', () => {
    expect(categoryTrends([slice('a', 1)], null).size).toBe(0)
  })
})

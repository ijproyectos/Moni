import { summarizeSmallExpenses } from './smallExpenses'

const group = (label: string, totalCents: number, count: number) => ({
  categoryId: label,
  categoryName: label,
  color: '#000',
  icon: 'x',
  label,
  count,
  totalCents,
  averageCents: 0,
  yearlyProjectionCents: 0,
})

describe('summarizeSmallExpenses', () => {
  it('adds up the count and keeps the three biggest labels', () => {
    const out = summarizeSmallExpenses({
      monthTotalCents: 20_000_00,
      groups: [group('Café', 5_000_00, 4), group('Kiosco', 9_000_00, 6), group('Subte', 2_000_00, 8), group('Chicle', 4_000_00, 2)],
    })
    expect(out).toEqual({ totalCents: 20_000_00, count: 20, topLabels: ['Kiosco', 'Café', 'Chicle'] })
  })

  it('is null without small expenses or data', () => {
    expect(summarizeSmallExpenses(undefined)).toBeNull()
    expect(summarizeSmallExpenses({ monthTotalCents: 0, groups: [] })).toBeNull()
    expect(summarizeSmallExpenses({ monthTotalCents: 0, groups: [group('Café', 0, 1)] })).toBeNull()
  })
})

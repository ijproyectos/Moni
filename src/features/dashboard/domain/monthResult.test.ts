import { monthResult, trimEmptyMonths } from './monthResult'

const m = (month: string, incomeCents: number, expenseCents: number) => ({
  month,
  incomeCents,
  expenseCents,
})

describe('monthResult', () => {
  it('reports what was left over', () => {
    expect(monthResult(1000, 400)).toEqual({ kind: 'surplus', cents: 600 })
  })
  it('reports what was missing', () => {
    expect(monthResult(400, 1000)).toEqual({ kind: 'shortfall', cents: 600 })
  })
  it('is null with no data or a tie', () => {
    expect(monthResult(0, 0)).toBeNull()
    expect(monthResult(500, 500)).toBeNull()
  })
})

describe('trimEmptyMonths', () => {
  it('collapses the leading empty months but keeps the previous and current ones', () => {
    const months = [
      m('1', 0, 0),
      m('2', 0, 0),
      m('3', 0, 0),
      m('4', 0, 0),
      m('5', 0, 0),
      m('6', 10, 5),
    ]
    expect(trimEmptyMonths(months).map((x) => x.month)).toEqual(['5', '6'])
  })
  it('starts at the first month with data and keeps gaps inside', () => {
    const months = [m('1', 0, 0), m('2', 10, 0), m('3', 0, 0), m('4', 0, 5), m('5', 1, 1)]
    expect(trimEmptyMonths(months).map((x) => x.month)).toEqual(['2', '3', '4', '5'])
  })
  it('keeps everything when there is data from the start, and handles short lists', () => {
    expect(trimEmptyMonths([m('1', 1, 1), m('2', 1, 1)])).toHaveLength(2)
    expect(trimEmptyMonths([m('1', 0, 0)])).toHaveLength(1)
    expect(trimEmptyMonths([])).toEqual([])
  })
})

import { makeTransaction } from '@/features/transactions/domain/testing'
import type { Category } from '@/features/categories/domain/category'
import { buildRecentMovements, daySpentCents } from './recentMovements'

const FOOD: Category = {
  id: 'cat-food',
  kind: 'expense',
  name: 'Comida',
  icon: 'Utensils',
  color: '#E5533D',
  archivedAt: null,
}
const categoriesById = new Map([[FOOD.id, FOOD]])
const accountNamesById = new Map([['acc-1', 'Efectivo']])

function build(
  transactions: Parameters<typeof buildRecentMovements>[0]['transactions'],
  limit = 20,
) {
  return buildRecentMovements({
    transactions,
    categoriesById,
    accountNamesById,
    limit,
  })
}

describe('buildRecentMovements', () => {
  it('lists the newest movements across months with their category and account', () => {
    const result = build([
      makeTransaction({
        id: 'old',
        occurredOn: '2026-10-05',
        accountId: 'acc-1',
        categoryId: FOOD.id,
      }),
      makeTransaction({
        id: 'new',
        occurredOn: '2026-11-01',
        accountId: 'acc-1',
        categoryId: null,
      }),
    ])
    expect(result.map((m) => m.id)).toEqual(['new', 'old'])
    expect(result[1]).toMatchObject({ categoryName: 'Comida', accountName: 'Efectivo' })
    expect(result[0]).toMatchObject({ categoryName: null })
  })

  it('breaks same-day ties by creation time and honours the limit', () => {
    const result = build(
      [
        makeTransaction({ id: 'a', occurredOn: '2026-10-05', createdAt: '2026-10-05T08:00:00Z' }),
        makeTransaction({ id: 'b', occurredOn: '2026-10-05', createdAt: '2026-10-05T09:00:00Z' }),
        makeTransaction({ id: 'c', occurredOn: '2026-10-04' }),
      ],
      2,
    )
    expect(result.map((m) => m.id)).toEqual(['b', 'a'])
  })

  it('leaves out scheduled installments and voided movements', () => {
    const result = build([
      makeTransaction({
        id: 'future',
        occurredOn: '2026-12-01',
        installmentPlanId: 'plan',
        status: 'scheduled',
      }),
      makeTransaction({ id: 'voided', status: 'voided' }),
      makeTransaction({ id: 'ok' }),
    ])
    expect(result.map((m) => m.id)).toEqual(['ok'])
  })

  it('keeps the confirmed current installment even when its statement date is ahead', () => {
    const result = build([
      makeTransaction({
        id: 'current',
        occurredOn: '2026-12-01',
        installmentPlanId: 'plan',
        status: 'posted',
      }),
    ])
    expect(result.map((m) => m.id)).toEqual(['current'])
  })
})

describe('daySpentCents', () => {
  const m = (kind: string, amountCents: number) => ({ kind, amountCents })

  it('adds plain expenses and the group expenses the person paid', () => {
    expect(
      daySpentCents([m('expense', 1_000), m('shared_payment', 2_500), m('expense', 500)]),
    ).toBe(4_000)
  })

  it('ignores income, savings, settlements, openings and adjustments', () => {
    expect(
      daySpentCents([
        m('income', 9_000),
        m('savings_out', 8_000),
        m('savings_in', 7_000),
        m('settlement_out', 6_000),
        m('settlement_in', 5_000),
        m('opening_in', 4_000),
        m('adjustment_in', 3_000),
        m('adjustment_out', 2_000),
        m('expense', 100),
      ]),
    ).toBe(100)
  })

  it('is zero without spending', () => {
    expect(daySpentCents([])).toBe(0)
    expect(daySpentCents([m('income', 100)])).toBe(0)
  })
})

import type { CardOverview } from '@/features/cards/domain/overview'
import type { FixedExpense, FixedExpenseOverview, Occurrence } from '@/features/fixedExpenses/domain/fixedExpense'
import type { Subscription, SubscriptionOverview } from '@/features/subscriptions/domain/subscription'
import { buildPaydayDues } from './paydayDues'

const fixed = (over: Partial<FixedExpense> = {}): FixedExpense => ({
  id: 'f1',
  kindId: 'k',
  name: 'Alquiler',
  amountCents: 500_000_00,
  period: 'monthly',
  nextDueOn: '2026-12-01',
  accountId: 'bank',
  accountName: 'Banco',
  accountKind: 'bank',
  categoryId: 'c',
  remind: true,
  status: 'active',
  ...over,
})
const occurrence = (over: Partial<Occurrence> = {}): Occurrence => ({
  id: 'o1',
  fixedExpenseId: 'f1',
  dueOn: '2026-11-16',
  rescheduledTo: null,
  expectedCents: 500_000_00,
  status: 'pending',
  note: null,
  ...over,
})
const overview = (expenses: FixedExpense[], occurrences: Occurrence[]): FixedExpenseOverview => ({
  today: '2026-11-15',
  expenses,
  occurrences,
  payments: [],
})
const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 's1',
  serviceId: 'x',
  name: 'Streaming',
  plan: null,
  amountCents: 10_000_00,
  currency: 'ARS',
  usdAmountCents: null,
  period: 'monthly',
  nextChargeOn: '2026-11-20',
  accountId: 'bank',
  accountName: 'Banco',
  accountKind: 'bank',
  categoryId: 'c',
  remind: true,
  status: 'active',
  ...over,
})
const subs = (subscriptions: Subscription[]): SubscriptionOverview => ({ today: '2026-11-15', subscriptions, charges: [] })
const cash = new Set(['bank'])
const none = { subscriptions: null, cards: [], cashAccountIds: cash }

describe('buildPaydayDues', () => {
  it('lists a pending bill and the next due date of an active fixed expense', () => {
    const dues = buildPaydayDues({ ...none, fixed: overview([fixed()], [occurrence()]) })
    expect(dues).toEqual([
      { name: 'Alquiler', dueOn: '2026-11-16', amountCents: 500_000_00, source: 'fijo', cashFunded: true },
      { name: 'Alquiler', dueOn: '2026-12-01', amountCents: 500_000_00, source: 'fijo', cashFunded: true },
    ])
  })

  it('leaves out paid and skipped bills, paused expenses and removed ones', () => {
    const dues = buildPaydayDues({
      ...none,
      fixed: overview(
        [fixed({ status: 'paused' }), fixed({ id: 'f2', status: 'removed' }), fixed({ id: 'f3' })],
        [occurrence({ status: 'paid' }), occurrence({ id: 'o2', status: 'skipped' }), occurrence({ id: 'o3' })],
      ),
    })
    // The pending bill belongs to the paused expense f1: not listed; f3 only brings its next due date.
    expect(dues.map((d) => `${d.name}@${d.dueOn}`)).toEqual(['Alquiler@2026-12-01'])
  })

  it('uses the date the person moved a bill to', () => {
    const dues = buildPaydayDues({ ...none, fixed: overview([fixed({ nextDueOn: '2027-01-01' })], [occurrence({ rescheduledTo: '2026-11-22' })]) })
    expect(dues[0]?.dueOn).toBe('2026-11-22')
  })

  it('flags what is charged to a card or an account outside the balance as not cash-funded', () => {
    const dues = buildPaydayDues({
      ...none,
      fixed: null,
      subscriptions: subs([sub({ accountId: 'card', accountKind: 'credit_card' }), sub({ id: 's2', name: 'Otro' })]),
    })
    expect(dues.map((d) => [d.name, d.cashFunded])).toEqual([
      ['Otro', true],
      ['Streaming', false],
    ])
  })

  it('leaves out paused and cancelled subscriptions', () => {
    const dues = buildPaydayDues({ ...none, fixed: null, subscriptions: subs([sub({ status: 'paused' }), sub({ id: 's2', status: 'cancelled' })]) })
    expect(dues).toEqual([])
  })

  it('counts closed unpaid card statements as cash payments and marks the open one as not counted', () => {
    const card = {
      statements: [
        { closingOn: '2026-11-05', dueOn: '2026-11-18', chargedCents: 90_00, paidCents: 0, remainingCents: 90_00, status: 'billed' },
        { closingOn: '2026-10-05', dueOn: '2026-10-18', chargedCents: 50_00, paidCents: 50_00, remainingCents: 0, status: 'paid' },
        { closingOn: '2026-12-05', dueOn: '2026-12-18', chargedCents: 30_00, paidCents: 0, remainingCents: 30_00, status: 'open' },
        { closingOn: '2027-01-05', dueOn: '2027-01-18', chargedCents: 10_00, paidCents: 0, remainingCents: 10_00, status: 'future' },
      ],
    } as unknown as CardOverview
    const dues = buildPaydayDues({ ...none, fixed: null, cards: [card] })
    expect(dues.map((d) => [d.dueOn, d.amountCents, d.cashFunded])).toEqual([
      ['2026-11-18', 90_00, true],
      ['2026-12-18', 30_00, false],
    ])
  })

  it('adds a labelled, not-counted line for due installments that are not confirmed yet', () => {
    const card = {
      dueDay: 18,
      statements: [],
      scheduledDueTotalCents: 140_00,
      scheduledByStatement: [
        { closingOn: '2026-11-05', amountCents: 140_00, count: 2, due: true },
        { closingOn: '2026-12-05', amountCents: 70_00, count: 1, due: false },
      ],
    } as unknown as CardOverview
    const dues = buildPaydayDues({ ...none, fixed: null, cards: [card] })
    expect(dues).toEqual([
      {
        name: 'Cuotas por confirmar (todavía no están en el resumen)',
        dueOn: '2026-11-18',
        amountCents: 140_00,
        source: 'tarjeta',
        cashFunded: false,
      },
    ])
  })

  it('lists every date of a weekly expense and subscription up to the horizon, not just the next one', () => {
    const dues = buildPaydayDues({
      fixed: overview([fixed({ period: 'weekly', nextDueOn: '2026-11-16' })], []),
      subscriptions: subs([sub({ period: 'weekly', nextChargeOn: '2026-11-17' })]),
      cards: [],
      cashAccountIds: cash,
    })
    const fixedDates = dues.filter((d) => d.source === 'fijo').map((d) => d.dueOn)
    const subDates = dues.filter((d) => d.source === 'suscripcion').map((d) => d.dueOn)
    // today 2026-11-15 + 62 days = 2027-01-16
    expect(fixedDates[0]).toBe('2026-11-16')
    expect(fixedDates.at(-1)).toBe('2027-01-11')
    expect(fixedDates).toHaveLength(9)
    expect(subDates[0]).toBe('2026-11-17')
    expect(subDates).toHaveLength(9)
  })
})

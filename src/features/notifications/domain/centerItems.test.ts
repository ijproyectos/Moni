import type { Notice } from '@/features/debts/domain/debts'
import type { BudgetStatus } from '@/features/budgets/domain/budget'
import type { Subscription, SubscriptionCharge } from '@/features/subscriptions/domain/subscription'
import { buildCenterItems, unreadCount } from './centerItems'

const TODAY = '2026-11-20'

const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 's1', serviceId: 'netflix', name: 'Netflix', plan: null, amountCents: 10_000_00, currency: 'ARS', usdAmountCents: null, period: 'monthly', nextChargeOn: '2026-11-22',
  accountId: 'a', accountName: 'Banco', accountKind: 'bank', categoryId: 'c', remind: true, status: 'active', ...over,
})
const charge = (over: Partial<SubscriptionCharge>): SubscriptionCharge => ({
  id: 'c1', subscriptionId: 's1', dueOn: '2026-11-01', amountCents: 8_000_00, originalUsdCents: null, fxRate: null, fxEstimated: false, status: 'posted', voidedElsewhere: false, failureReason: null,
  negativeBalance: false, overLimit: false, balanceAfterCents: null, possibleDuplicate: null, ...over,
})
const notice = (over: Partial<Notice> = {}): Notice =>
  ({ id: 'n1', kind: 'join_approved', groupId: 'g', groupName: 'IJ', actorId: 'u', actorName: 'Ana', amountCents: 0, reportId: null, readAt: null, createdAt: '2026-11-19T10:00:00Z', ...over }) as Notice
const budget = (over: Partial<BudgetStatus> = {}): BudgetStatus =>
  ({ budgetId: 'b', categoryId: 'cat', name: 'Comida', color: '#fff', icon: 'Utensils', amountCents: 100, spentCents: 50, remainingCents: 50, percent: 50, state: 'ok', ...over }) as BudgetStatus

describe('buildCenterItems', () => {
  it('is empty without real events: nothing is invented', () => {
    expect(buildCenterItems({ today: TODAY, notices: [], subscriptions: [], charges: [], budgets: [] })).toEqual([])
  })

  it('turns real events into notices: group notices, a charge due soon, a price increase and a category over its limit', () => {
    const items = buildCenterItems({
      today: TODAY,
      notices: [notice()],
      subscriptions: [sub()],
      charges: [charge({ id: 'c0', dueOn: '2026-10-01', amountCents: 8_000_00 }), charge({ id: 'c1', dueOn: '2026-11-18', amountCents: 10_000_00 })],
      budgets: [budget({ state: 'over' }), budget({ categoryId: 'x', name: 'Súper', state: 'ok' })],
    })
    expect(items.map((i) => i.kind).sort()).toEqual(['budget', 'group', 'payment_charged', 'payment_due', 'price_increase'])
    expect(items.find((i) => i.kind === 'price_increase')?.text).toBe('Netflix subió de $8.000 a $10.000.')
    expect(items.find((i) => i.kind === 'payment_due')?.to).toBe('/recurrentes?suscripcion=s1')
    const charged = items.find((i) => i.kind === 'payment_charged')
    expect(charged).toMatchObject({ key: 'charged:c1', text: 'Netflix registrado: $10.000 el 18/11.', to: '/recurrentes?suscripcion=s1' })
    expect(items.find((i) => i.kind === 'group')?.to).toBe('/grupos/avisos?aviso=n1')
  })

  it('does not repeat an event and ignores paused subscriptions, far charges and price drops', () => {
    const items = buildCenterItems({
      today: TODAY,
      notices: [],
      subscriptions: [sub({ status: 'paused' }), sub({ id: 's2', nextChargeOn: '2026-12-30' })],
      charges: [charge({ subscriptionId: 's2', dueOn: '2026-11-01', amountCents: 5_000_00 }), charge({ id: 'c9', subscriptionId: 's2', dueOn: '2026-10-01', amountCents: 9_000_00 })],
      budgets: [],
    })
    expect(items).toEqual([])
  })

  it('counts unread: notices by the database, the rest by what this device marked', () => {
    const items = buildCenterItems({ today: TODAY, notices: [notice(), notice({ id: 'n2', readAt: '2026-11-19T12:00:00Z' })], subscriptions: [sub()], charges: [], budgets: [] })
    expect(unreadCount(items, new Set())).toBe(2)
    expect(unreadCount(items, new Set(items.filter((i) => i.source === 'derived').map((i) => i.key)))).toBe(1)
  })
})

describe('buildCenterItems: preferences', () => {
  it('leaves out what the person turned off, and keeps the notices of groups', () => {
    const input = {
      today: TODAY,
      notices: [notice()],
      subscriptions: [sub()],
      charges: [charge({ id: 'c0', dueOn: '2026-10-01', amountCents: 8_000_00 }), charge({ id: 'c1', dueOn: '2026-11-18', amountCents: 10_000_00 })],
      budgets: [budget({ state: 'over' })],
    }
    const items = buildCenterItems({ ...input, show: { paymentsDue: false, priceChanges: false, budgets: false } })
    expect(items.map((i) => i.kind)).toEqual(['group'])
    expect(buildCenterItems({ ...input, show: { paymentsDue: true, priceChanges: false, budgets: false } }).map((i) => i.kind).sort()).toEqual(['group', 'payment_charged', 'payment_due'])
  })

  it('keeps notices for a week: an older price change is not shown, and events say they carry no hour', () => {
    const old = buildCenterItems({
      today: TODAY,
      notices: [],
      subscriptions: [sub()],
      charges: [charge({ id: 'c0', dueOn: '2026-10-01', amountCents: 8_000_00 }), charge({ id: 'c1', dueOn: '2026-11-01', amountCents: 10_000_00 })],
      budgets: [],
    })
    expect(old.some((i) => i.kind === 'price_increase')).toBe(false)
    const items = buildCenterItems({ today: TODAY, notices: [notice()], subscriptions: [sub()], charges: [], budgets: [] })
    expect(items.find((i) => i.kind === 'group')?.hasTime).toBe(true)
  })
})

describe('buildCenterItems: installments to confirm', () => {
  const base = { today: TODAY, notices: [], subscriptions: [], charges: [], budgets: [] }

  it('adds one notice that links to the cuotas screen when some are waiting', () => {
    const [item] = buildCenterItems({ ...base, installmentsToConfirm: { count: 3, totalCents: 210_000_00 } })
    expect(item).toMatchObject({
      key: 'installments_due:3:21000000',
      kind: 'installments_due',
      text: 'Tenés 3 cuotas para confirmar.',
      to: '/cuentas?tab=cuotas',
      source: 'derived',
    })
  })

  it('confirming one of two installments gives a different key even if the count later matches again', () => {
    const key = (count: number, totalCents: number) =>
      buildCenterItems({ ...base, installmentsToConfirm: { count, totalCents } })[0]?.key
    const twoDue = key(2, 140_000_00)
    const afterConfirmingOne = key(1, 70_000_00)
    // Later another installment becomes due: two again, but not the same two.
    const twoAgain = key(2, 150_000_00)
    expect(afterConfirmingOne).not.toBe(twoDue)
    expect(twoAgain).not.toBe(twoDue)
    expect(key(2, 140_000_00)).toBe(twoDue)
  })

  it('speaks in singular and changes its key when the count changes (read state starts over)', () => {
    const one = buildCenterItems({ ...base, installmentsToConfirm: { count: 1, totalCents: 70_000_00 } })
    expect(one[0]?.text).toBe('Tenés 1 cuota para confirmar.')
    expect(one[0]?.key).not.toBe(
      buildCenterItems({ ...base, installmentsToConfirm: { count: 2, totalCents: 70_000_00 } })[0]?.key,
    )
  })

  it('shows nothing without installments to confirm, or when the person turned it off', () => {
    expect(buildCenterItems({ ...base, installmentsToConfirm: { count: 0, totalCents: 0 } })).toEqual([])
    expect(buildCenterItems(base)).toEqual([])
    expect(
      buildCenterItems({
        ...base,
        installmentsToConfirm: { count: 2, totalCents: 1 },
        show: { paymentsDue: true, priceChanges: true, budgets: true, installmentsDue: false },
      }),
    ).toEqual([])
  })
})

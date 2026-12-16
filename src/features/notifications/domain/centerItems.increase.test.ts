import { describe, expect, it } from 'vitest'
import type { Subscription, SubscriptionCharge } from '@/features/subscriptions/domain/subscription'
import { buildCenterItems } from './centerItems'

const TODAY = '2026-12-12'
const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 'sub-1', serviceId: 'netflix', name: 'Netflix', plan: null, amountCents: 1_250_000, currency: 'ARS', usdAmountCents: null,
  period: 'monthly', nextChargeOn: '2027-01-10', accountId: 'a', accountName: 'Galicia', accountKind: 'bank', categoryId: 'c',
  remind: true, status: 'active', ...over,
})
const charge = (id: string, dueOn: string, amountCents: number, usd: number | null = null): SubscriptionCharge => ({
  id, subscriptionId: 'sub-1', dueOn, amountCents, originalUsdCents: usd, fxRate: null, fxEstimated: false, status: 'posted',
  voidedElsewhere: false, failureReason: null, negativeBalance: false, overLimit: false, balanceAfterCents: null, possibleDuplicate: null,
})
const base = { today: TODAY, notices: [], budgets: [] }

describe('center: subscription price increase', () => {
  it('announces a peso increase and never one caused by the dollar moving', () => {
    const peso = buildCenterItems({ ...base, subscriptions: [sub()], charges: [charge('c1', '2026-11-10', 990_000), charge('c2', '2026-12-10', 1_250_000)] })
    expect(peso.find((i) => i.kind === 'price_increase')?.text).toBe('Netflix subió de $9.900 a $12.500.')
    const dollar = buildCenterItems({
      ...base,
      subscriptions: [sub({ currency: 'USD', usdAmountCents: 2000 })],
      charges: [charge('c1', '2026-11-10', 2_000_000, 2000), charge('c2', '2026-12-10', 2_600_000, 2000)],
    })
    expect(dollar.find((i) => i.kind === 'price_increase')).toBeUndefined()
    const mixed = buildCenterItems({ ...base, subscriptions: [sub()], charges: [charge('c1', '2026-11-10', 990_000), charge('c2', '2026-12-10', 2_600_000, 2000)] })
    expect(mixed.find((i) => i.kind === 'price_increase')).toBeUndefined()
  })

  it('a kept increase is not announced again; a reminder shows only from its day', () => {
    const charges = [charge('c1', '2026-11-10', 990_000), charge('c2', '2026-12-10', 1_250_000)]
    const eventKey = 'subinc:sub-1:c1:c2'
    const kept = buildCenterItems({ ...base, subscriptions: [sub()], charges, increaseNotices: [{ eventKey, subscriptionId: 'sub-1', status: 'kept', remindOn: null }] })
    expect(kept.find((i) => i.kind === 'price_increase')).toBeUndefined()
    const early = buildCenterItems({ ...base, subscriptions: [sub()], charges, increaseNotices: [{ eventKey, subscriptionId: 'sub-1', status: 'reminder_set', remindOn: '2026-12-20' }] })
    expect(early.find((i) => i.kind === 'price_increase')).toBeUndefined()
    const due = buildCenterItems({ ...base, subscriptions: [sub()], charges, increaseNotices: [{ eventKey, subscriptionId: 'sub-1', status: 'reminder_set', remindOn: '2026-12-12' }] })
    const item = due.find((i) => i.kind === 'price_increase')
    expect(item?.key).toBe(`price-reminder:${eventKey}`)
    expect(item?.to).toBe('/recurrentes?suscripcion=sub-1')
  })
})

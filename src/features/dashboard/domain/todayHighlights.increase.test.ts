import { describe, expect, it } from 'vitest'
import {
  detectConfirmedIncreases,
  dueIncreaseReminders,
  openIncreases,
  type IncreaseNoticeRow,
} from '@/features/subscriptions/domain/priceIncreaseNotice'
import type { Subscription, SubscriptionCharge } from '@/features/subscriptions/domain/subscription'
import { buildTodayHighlights } from './todayHighlights'

const TODAY = '2026-12-16'
const sub: Subscription = {
  id: 'sub-1', serviceId: 'netflix', name: 'Netflix', plan: null, amountCents: 1_250_000, currency: 'ARS', usdAmountCents: null,
  period: 'monthly', nextChargeOn: '2027-01-10', accountId: 'a', accountName: 'Galicia', accountKind: 'bank', categoryId: 'c',
  remind: true, status: 'active',
}
const charge = (id: string, dueOn: string, amountCents: number): SubscriptionCharge => ({
  id, subscriptionId: 'sub-1', dueOn, amountCents, originalUsdCents: null, fxRate: null, fxEstimated: false, status: 'posted',
  voidedElsewhere: false, failureReason: null, negativeBalance: false, overLimit: false, balanceAfterCents: null, possibleDuplicate: null,
})
const all = detectConfirmedIncreases([sub], [charge('c1', '2026-11-10', 990_000), charge('c2', '2026-12-10', 1_250_000)], TODAY)

const eventKey = all[0]?.eventKey ?? ''

function build(rows: IncreaseNoticeRow[]) {
  return buildTodayHighlights({
    today: TODAY,
    centerItems: [],
    insights: [],
    dismissed: new Set(),
    allowance: { kind: 'none' } as never,
    status: null,
    // No push preference, subscription or permission is an input: the in-app card works with push turned off.
    increases: { open: openIncreases(all, rows, TODAY), reminders: dueIncreaseReminders(all, rows, TODAY) },
  })
}

describe('Home: confirmed price increase card', () => {
  it('shows a short title, one reason line with both prices and ONE action (works with push off)', () => {
    const [card] = build([])
    expect(card).toMatchObject({
      kind: 'subscription_increase',
      title: 'Subió una suscripción',
      action: 'Ver los cobros',
      to: '/recurrentes?suscripcion=sub-1',
      urgent: false,
    })
    expect(card?.subtitle).toContain('pasó de $9.900 a $12.500')
  })

  it('"Mantener" persists: a kept increase is gone, and stays gone', () => {
    const kept: IncreaseNoticeRow[] = [{ eventKey: eventKey, subscriptionId: 'sub-1', status: 'kept', remindOn: null }]
    expect(build(kept)).toEqual([])
  })

  it('a requested reminder appears on its day, with the renewal date, never as an urgent due', () => {
    const rows: IncreaseNoticeRow[] = [{ eventKey: eventKey, subscriptionId: 'sub-1', status: 'reminder_set', remindOn: TODAY }]
    const [card] = build(rows)
    expect(card).toMatchObject({ kind: 'subscription_reminder', urgent: false, action: 'Ver los cobros' })
    expect(card?.subtitle).toContain('10/01')
  })

  it('without the saved decisions, the plain price-rise row is untouched', () => {
    const rows = buildTodayHighlights({
      today: TODAY,
      centerItems: [
        { key: 'price:sub-1:2026-12-10', kind: 'price_increase', text: 'Netflix subió', to: '/recurrentes', at: '2026-12-10T00:00:00Z', source: 'derived', hasTime: false },
      ],
      insights: [],
      dismissed: new Set(),
      allowance: { kind: 'none' } as never,
      status: null,
    })
    expect(rows[0]?.kind).toBe('price_increase')
  })
})

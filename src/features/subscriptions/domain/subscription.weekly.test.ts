import {
  antSubscriptions,
  monthlyAmountCents,
  monthlyEstimateCents,
  parseSubscriptionOverview,
  periodRhythm,
  upcomingChargeDates,
  yearlyEstimateCents,
  type Subscription,
} from './subscription'
import { referencePrice } from './referencePrices'
import { resolveReferencePrice } from './referencePriceTable'

const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 's1',
  serviceId: 'custom',
  name: 'Pilates',
  plan: null,
  amountCents: 12_000_00,
  currency: 'ARS',
  usdAmountCents: null,
  period: 'weekly',
  nextChargeOn: '2027-01-11',
  accountId: 'a1',
  accountName: 'Galicia',
  accountKind: 'bank',
  categoryId: 'c1',
  remind: true,
  status: 'active',
  ...over,
})

describe('weekly subscriptions', () => {
  it('monthly and yearly estimates: x 52 / 12 and x 52', () => {
    expect(monthlyAmountCents(sub())).toBe(5_200_000) // 12.000 x 52 / 12 = 52.000
    expect(monthlyEstimateCents([sub()])).toBe(5_200_000)
    expect(yearlyEstimateCents([sub()])).toBe(624_000_00)
    expect(monthlyEstimateCents([sub({ amountCents: 10_000_00 })])).toBe(4_333_300)
  })

  it('the existing frequencies are untouched', () => {
    const subs = [sub({ period: 'monthly', amountCents: 18_000_00 }), sub({ id: 'y', period: 'yearly', amountCents: 120_000_00 })]
    expect(monthlyEstimateCents(subs)).toBe(28_000_00)
    expect(yearlyEstimateCents(subs)).toBe(18_000_00 * 12 + 120_000_00)
  })

  it('weekly subscriptions are compared per month for the ants', () => {
    const cheap = sub({ amountCents: 1_000_00 }) // 4.333 per month
    expect(antSubscriptions([cheap, sub()], 10_000_00)).toEqual([cheap])
  })

  it('rhythm text', () => {
    expect(periodRhythm('weekly')).toBe('por semana')
    expect(periodRhythm('monthly')).toBe('por mes')
    expect(periodRhythm('yearly')).toBe('por año')
  })

  it('lists every charge date up to the horizon for a weekly one, a single date for the others', () => {
    const monthly = sub({ id: 'm', name: 'Netflix', period: 'monthly', nextChargeOn: '2027-01-15' })
    const dates = upcomingChargeDates([sub(), monthly, sub({ id: 'x', status: 'paused' })], '2027-01-31')
    expect(dates.map((d) => `${d.subscription.name} ${d.date}`).sort()).toEqual([
      'Netflix 2027-01-15',
      'Pilates 2027-01-11',
      'Pilates 2027-01-18',
      'Pilates 2027-01-25',
    ])
  })

  it('has no reference price (never derived from monthly or yearly ones)', () => {
    expect(referencePrice('netflix', 'Estándar', 'weekly')).toBeUndefined()
    expect(resolveReferencePrice([], 'netflix', 'Estándar', 'weekly')).toBeUndefined()
  })

  it('parses weekly from the overview', () => {
    const parsed = parseSubscriptionOverview({
      today: '2027-01-05',
      subscriptions: [
        {
          id: 's',
          service_id: 'custom',
          name: 'Pilates',
          plan: null,
          amount: 12000,
          period: 'weekly',
          next_charge_on: '2027-01-11',
          account_id: 'a',
          account_name: 'Galicia',
          account_kind: 'bank',
          category_id: 'c',
          remind: true,
          status: 'active',
        },
      ],
      charges: [],
    })
    expect(parsed.subscriptions[0]?.period).toBe('weekly')
  })
})

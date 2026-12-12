import {
  monthlyEstimateCents,
  needsAttention,
  chargeIncrease,
  formatFxRate,
  formatUsdCents,
  parseSubscriptionOverview,
  remindersFor,
  upcomingCharges,
  yearlyEstimateCents,
  type Subscription,
  type SubscriptionCharge,
} from './subscription'

const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 's1',
  serviceId: 'netflix',
  name: 'Netflix',
  plan: null,
  amountCents: 18_000_00,
  currency: 'ARS',
  usdAmountCents: null,
  period: 'monthly',
  nextChargeOn: '2026-11-18',
  accountId: 'a1',
  accountName: 'Galicia',
  accountKind: 'bank',
  categoryId: 'c1',
  remind: true,
  status: 'active',
  ...over,
})

const charge = (over: Partial<SubscriptionCharge> = {}): SubscriptionCharge => ({
  id: 'ch1',
  subscriptionId: 's1',
  dueOn: '2026-10-18',
  amountCents: 18_000_00,
  originalUsdCents: null,
  fxRate: null,
  fxEstimated: false,
  status: 'posted',
  voidedElsewhere: false,
  failureReason: null,
  negativeBalance: false,
  overLimit: false,
  balanceAfterCents: null,
  possibleDuplicate: null,
  ...over,
})

describe('subscription totals', () => {
  it('counts only active ones; a yearly subscription is a twelfth per month', () => {
    const subs = [
      sub({ amountCents: 18_000_00 }),
      sub({ id: 's2', period: 'yearly', amountCents: 120_000_00 }),
      sub({ id: 's3', status: 'paused', amountCents: 99_000_00 }),
      sub({ id: 's4', status: 'cancelled', amountCents: 99_000_00 }),
    ]
    expect(monthlyEstimateCents(subs)).toBe(18_000_00 + 10_000_00)
    expect(yearlyEstimateCents(subs)).toBe(18_000_00 * 12 + 120_000_00)
  })
})

describe('monthly estimate rounding', () => {
  it('rounds a yearly share to whole pesos', () => {
    expect(monthlyEstimateCents([sub({ period: 'yearly', amountCents: 95_000_00 })])).toBe(7_917_00)
  })
})

describe('reminders', () => {
  it('reminds exactly one day before, with the account name', () => {
    const subs = [sub({ nextChargeOn: '2026-11-18' })]
    expect(remindersFor(subs, '2026-11-17')).toEqual([
      { subscriptionId: 's1', text: 'Mañana se cobra Netflix: $18.000 de Galicia' },
    ])
    expect(remindersFor(subs, '2026-11-16')).toEqual([])
    expect(remindersFor(subs, '2026-11-18')).toEqual([])
  })

  it('crosses month and year ends', () => {
    expect(remindersFor([sub({ nextChargeOn: '2027-01-01' })], '2026-12-31')).toHaveLength(1)
  })

  it('skips paused, cancelled and subscriptions with reminders off', () => {
    const date = { nextChargeOn: '2026-11-18' }
    const subs = [
      sub({ ...date, status: 'paused' }),
      sub({ ...date, id: 's2', status: 'cancelled' }),
      sub({ ...date, id: 's3', remind: false }),
    ]
    expect(remindersFor(subs, '2026-11-17')).toEqual([])
  })
})

describe('upcoming charges', () => {
  it('orders active subscriptions by date and leaves the others out', () => {
    const list = upcomingCharges([
      sub({ id: 'b', name: 'Spotify', nextChargeOn: '2026-11-20' }),
      sub({ id: 'a', name: 'Netflix', nextChargeOn: '2026-11-18' }),
      sub({ id: 'c', status: 'paused', nextChargeOn: '2026-11-01' }),
    ])
    expect(list.map((s) => s.id)).toEqual(['a', 'b'])
  })
})

describe('charges that need attention', () => {
  it('flags negative balance, possible duplicates and failures, not voided ones', () => {
    expect(needsAttention(charge())).toBe(false)
    expect(needsAttention(charge({ negativeBalance: true }))).toBe(true)
    expect(needsAttention(charge({ overLimit: true }))).toBe(true)
    expect(
      needsAttention(
        charge({
          possibleDuplicate: { id: 't', occurredOn: '2026-10-17', note: null, amountCents: 1 },
        }),
      ),
    ).toBe(true)
    expect(needsAttention(charge({ status: 'failed' }))).toBe(true)
    expect(needsAttention(charge({ negativeBalance: true, status: 'not_charged' }))).toBe(false)
    expect(needsAttention(charge({ negativeBalance: true, voidedElsewhere: true }))).toBe(false)
  })
})

describe('parseSubscriptionOverview', () => {
  it('converts the database JSON (amounts in pesos) to cents', () => {
    const parsed = parseSubscriptionOverview({
      today: '2026-10-29',
      subscriptions: [
        {
          id: 's1',
          service_id: 'netflix',
          name: 'Netflix',
          plan: 'Estándar',
          amount: 18000,
          period: 'monthly',
          next_charge_on: '2026-11-18',
          account_id: 'a1',
          account_name: 'Galicia',
          account_kind: 'bank',
          category_id: 'c1',
          remind: true,
          status: 'active',
        },
      ],
      charges: [
        {
          id: 'ch1',
          subscription_id: 's1',
          due_on: '2026-10-18',
          amount: 18000.5,
          status: 'posted',
          voided_elsewhere: null,
          failure_reason: null,
          negative_balance: true,
          over_limit: null,
          balance_after: -7000,
          possible_duplicate: {
            id: 't1',
            occurred_on: '2026-10-17',
            note: 'netflix',
            amount: 18000.5,
          },
        },
      ],
    })
    expect(parsed.subscriptions[0]).toMatchObject({ amountCents: 18_000_00, plan: 'Estándar' })
    expect(parsed.charges[0]).toMatchObject({
      amountCents: 18_000_50,
      voidedElsewhere: false,
      balanceAfterCents: -7_000_00,
      possibleDuplicate: { id: 't1', amountCents: 18_000_50 },
    })
  })

  it('rejects malformed data instead of showing wrong numbers', () => {
    expect(() =>
      parseSubscriptionOverview({ today: '2026-10-29', subscriptions: [{}], charges: [] }),
    ).toThrow()
  })
})

describe('dollar subscriptions', () => {
  it('formats US$ and the exchange rate', () => {
    expect(formatUsdCents(20_00)).toBe('US$ 20')
    expect(formatUsdCents(20_50)).toBe('US$ 20,50')
    expect(formatUsdCents(1_234_00)).toBe('US$ 1.234')
    expect(formatFxRate(1350)).toBe('$1.350')
    expect(formatFxRate(1350.5)).toBe('$1.350,50')
  })

  it('parses currency, usd_amount and the charge conversion; old payloads default to ARS', () => {
    const parsed = parseSubscriptionOverview({
      today: '2026-10-29',
      subscriptions: [
        {
          id: 's1', service_id: 'custom', name: 'ChatGPT', plan: null, amount: 27000, currency: 'USD', usd_amount: '20.00',
          period: 'monthly', next_charge_on: '2026-11-18', account_id: 'a1', account_name: 'Galicia', account_kind: 'bank',
          category_id: 'c1', remind: true, status: 'active',
        },
        {
          id: 's2', service_id: 'netflix', name: 'Netflix', plan: null, amount: 18000,
          period: 'monthly', next_charge_on: '2026-11-18', account_id: 'a1', account_name: 'Galicia', account_kind: 'bank',
          category_id: 'c1', remind: true, status: 'active',
        },
      ],
      charges: [
        {
          id: 'ch1', subscription_id: 's1', due_on: '2026-10-18', amount: 27000, original_amount: 20, original_currency: 'USD',
          fx_rate: '1350.0000', fx_rate_day: '2026-10-18', fx_estimated: true, status: 'posted', voided_elsewhere: false,
          failure_reason: null, negative_balance: false, over_limit: false, balance_after: null, possible_duplicate: null,
        },
        {
          id: 'ch2', subscription_id: 's2', due_on: '2026-10-18', amount: 18000, status: 'posted', voided_elsewhere: false,
          failure_reason: null, negative_balance: false, over_limit: false, balance_after: null, possible_duplicate: null,
        },
      ],
    })
    expect(parsed.subscriptions[0]).toMatchObject({ currency: 'USD', usdAmountCents: 20_00, amountCents: 27_000_00 })
    expect(parsed.subscriptions[1]).toMatchObject({ currency: 'ARS', usdAmountCents: null })
    expect(parsed.charges[0]).toMatchObject({ originalUsdCents: 20_00, fxRate: 1350, fxEstimated: true })
    expect(parsed.charges[1]).toMatchObject({ originalUsdCents: null, fxRate: null, fxEstimated: false })
  })

  it('measures an increase in dollars when both charges are in dollars', () => {
    const usd = (amountCents: number, originalUsdCents: number) => ({ amountCents, originalUsdCents })
    // The dollar went up 10% but the service did not: no increase.
    expect(chargeIncrease(usd(27_000_00, 20_00), usd(29_700_00, 20_00))).toBeNull()
    // The service went from US$ 20 to US$ 24: +20%, even though pesos grew more.
    expect(chargeIncrease(usd(27_000_00, 20_00), usd(36_000_00, 24_00))).toEqual({
      percent: 20,
      usd: true,
      fromCents: 20_00,
      toCents: 24_00,
    })
  })

  it('keeps comparing pesos for peso charges and ignores a currency change', () => {
    const ars = (amountCents: number) => ({ amountCents, originalUsdCents: null })
    expect(chargeIncrease(ars(1_000_00), ars(1_200_00))).toMatchObject({ percent: 20, usd: false })
    expect(chargeIncrease(ars(1_000_00), { amountCents: 36_000_00, originalUsdCents: 24_00 })).toBeNull()
  })
})

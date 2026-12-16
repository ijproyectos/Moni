import { describe, expect, it } from 'vitest'
import {
  detectConfirmedIncreases,
  dueIncreaseReminders,
  increaseEventKey,
  increaseLine,
  openIncreases,
  reminderDayFor,
  type IncreaseNoticeRow,
} from './priceIncreaseNotice'
import type { Subscription, SubscriptionCharge } from './subscription'

const TODAY = '2026-12-16'

function sub(over: Partial<Subscription> = {}): Subscription {
  return {
    id: 'sub-1',
    serviceId: 'netflix',
    name: 'Netflix',
    plan: null,
    amountCents: 1_250_000,
    currency: 'ARS',
    usdAmountCents: null,
    period: 'monthly',
    nextChargeOn: '2027-01-10',
    accountId: 'acc',
    accountName: 'Galicia',
    accountKind: 'bank',
    categoryId: 'cat',
    remind: true,
    status: 'active',
    ...over,
  }
}

function charge(id: string, dueOn: string, amountCents: number, over: Partial<SubscriptionCharge> = {}): SubscriptionCharge {
  return {
    id,
    subscriptionId: 'sub-1',
    dueOn,
    amountCents,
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
  }
}

function only<T>(list: readonly T[]): T {
  const [item] = list
  if (item === undefined) throw new Error('expected one item')
  return item
}

const peso = [charge('c1', '2026-11-10', 990_000), charge('c2', '2026-12-10', 1_250_000)]

describe('detectConfirmedIncreases', () => {
  it('detects a peso increase from the last two effective charges, with a stable event key', () => {
    const [inc] = detectConfirmedIncreases([sub()], peso, TODAY)
    expect(inc).toMatchObject({ fromCents: 990_000, toCents: 1_250_000, usd: false, percent: 26 })
    expect(inc?.eventKey).toBe(increaseEventKey('sub-1', 'c1', 'c2'))
    expect(inc?.eventKey).toBe('subinc:sub-1:c1:c2')
    // Same input, same key; the order the charges arrive in does not matter.
    expect(detectConfirmedIncreases([sub()], [...peso].reverse(), TODAY)[0]?.eventKey).toBe(inc?.eventKey)
  })

  it('a new pair of charges is a new event (and the old key is not reused)', () => {
    const next = [...peso, charge('c3', '2027-01-10', 1_500_000)]
    const [inc] = detectConfirmedIncreases([sub()], next, '2027-01-11')
    expect(inc?.eventKey).toBe('subinc:sub-1:c2:c3')
  })

  it('compares dollars with dollars: the dollar moving is not an increase', () => {
    const usd = [
      charge('c1', '2026-11-10', 2_000_000, { originalUsdCents: 2000, fxRate: 1000 }),
      charge('c2', '2026-12-10', 2_600_000, { originalUsdCents: 2000, fxRate: 1300 }),
    ]
    expect(detectConfirmedIncreases([sub({ currency: 'USD', usdAmountCents: 2000 })], usd, TODAY)).toEqual([])
    const raised = [only(usd), charge('c2', '2026-12-10', 3_250_000, { originalUsdCents: 2500, fxRate: 1300 })]
    const inc = only(detectConfirmedIncreases([sub({ currency: 'USD', usdAmountCents: 2500 })], raised, TODAY))
    expect(inc).toMatchObject({ usd: true, fromCents: 2000, toCents: 2500 })
    expect(increaseLine(inc)).toBe('Pasó de US$ 20 a US$ 25')
  })

  it('never compares across currencies', () => {
    const mixed = [charge('c1', '2026-11-10', 900_000), charge('c2', '2026-12-10', 2_600_000, { originalUsdCents: 2000, fxRate: 1300 })]
    expect(detectConfirmedIncreases([sub()], mixed, TODAY)).toEqual([])
    const mixedReverse = [charge('c1', '2026-11-10', 2_600_000, { originalUsdCents: 2000, fxRate: 1300 }), charge('c2', '2026-12-10', 3_000_000)]
    expect(detectConfirmedIncreases([sub()], mixedReverse, TODAY)).toEqual([])
  })

  it('ignores voided / not charged charges and inactive subscriptions', () => {
    const voided = [only(peso), charge('c2', '2026-12-10', 1_250_000, { voidedElsewhere: true })]
    expect(detectConfirmedIncreases([sub()], voided, TODAY)).toEqual([])
    expect(detectConfirmedIncreases([sub({ status: 'paused' })], peso, TODAY)).toEqual([])
  })

  it('the renewal date is only set when verified (active, from the server, still to come)', () => {
    expect(detectConfirmedIncreases([sub()], peso, TODAY)[0]?.nextRenewalOn).toBe('2027-01-10')
    expect(detectConfirmedIncreases([sub({ nextChargeOn: '2026-12-01' })], peso, TODAY)[0]?.nextRenewalOn).toBeNull()
    expect(detectConfirmedIncreases([sub({ nextChargeOn: '2026-12-10' })], peso, TODAY)[0]?.nextRenewalOn).toBeNull()
  })
})

describe('saved decisions', () => {
  const inc = only(detectConfirmedIncreases([sub()], peso, TODAY))
  const row = (status: IncreaseNoticeRow['status'], remindOn: string | null = null): IncreaseNoticeRow => ({
    eventKey: inc.eventKey,
    subscriptionId: 'sub-1',
    status,
    remindOn,
  })

  it('an undecided increase is open; kept persists and hides the card; reminder_set hides it until its day', () => {
    expect(openIncreases([inc], [], TODAY)).toHaveLength(1)
    expect(openIncreases([inc], [row('open')], TODAY)).toHaveLength(1)
    expect(openIncreases([inc], [row('kept')], TODAY)).toEqual([])
    expect(openIncreases([inc], [row('reminder_set', '2027-01-09')], TODAY)).toEqual([])
  })

  it('a kept increase of an OLD pair does not hide a new increase', () => {
    const next = detectConfirmedIncreases([sub()], [...peso, charge('c3', '2027-01-10', 1_500_000)], '2027-01-11')
    expect(openIncreases(next, [row('kept')], '2027-01-11')).toHaveLength(1)
  })

  it('an old, undecided increase stops showing (a yearly charge from long ago is not news)', () => {
    expect(openIncreases([inc], [], '2027-03-01')).toEqual([])
  })

  it('a requested reminder shows only from its day on', () => {
    expect(dueIncreaseReminders([inc], [row('reminder_set', '2026-12-20')], TODAY)).toEqual([])
    expect(dueIncreaseReminders([inc], [row('reminder_set', '2026-12-16')], TODAY)).toHaveLength(1)
    expect(dueIncreaseReminders([inc], [row('kept')], TODAY)).toEqual([])
  })

  it('offers a reminder day only with a verified renewal date', () => {
    expect(reminderDayFor(inc, TODAY)).toBe('2027-01-09')
    expect(reminderDayFor({ nextRenewalOn: null }, TODAY)).toBeNull()
    // Renews tomorrow: the day before is today, never the past.
    expect(reminderDayFor({ nextRenewalOn: '2026-12-16' }, TODAY)).toBe(TODAY)
  })
})

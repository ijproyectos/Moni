import type { AhorroEntry } from '@/features/ahorros/domain/ahorros'
import type { SavingsMovement } from '@/features/goals/domain/savings'
import { recordedSavingsOfMonth, registeredSavingsBalanceArs } from './recordedSavings'

const MONTH = '2026-11-01'

const entry = (over: Partial<AhorroEntry>): AhorroEntry => ({
  id: 'e',
  currency: 'ARS',
  kind: 'deposit',
  amountCents: 10_000_00,
  occurredOn: '2026-11-05',
  note: null,
  accountId: null,
  status: 'posted',
  createdAt: '2026-11-05T12:00:00Z',
  ...over,
})
const movement = (over: Partial<SavingsMovement>): SavingsMovement => ({
  id: 'm',
  goalId: 'g',
  kind: 'deposit',
  amountCents: 5_000_00,
  occurredOn: '2026-11-07',
  note: null,
  status: 'posted',
  ...over,
})

describe('recordedSavingsOfMonth', () => {
  it('(a) is null, not zero, when nothing is recorded', () => {
    expect(recordedSavingsOfMonth(MONTH, [], [])).toEqual({ arsNetCents: null, hasUsd: false })
  })

  it('(b) sums only free savings', () => {
    const r = recordedSavingsOfMonth(MONTH, [entry({}), entry({ id: 'e2', amountCents: 2_000_00 })], [])
    expect(r.arsNetCents).toBe(12_000_00)
  })

  it('(c) sums only goal deposits', () => {
    expect(recordedSavingsOfMonth(MONTH, [], [movement({})]).arsNetCents).toBe(5_000_00)
  })

  it('(d) adds both, net of withdrawals on each side', () => {
    const r = recordedSavingsOfMonth(
      MONTH,
      [entry({}), entry({ id: 'w', kind: 'withdrawal', amountCents: 3_000_00 })],
      [movement({}), movement({ id: 'mw', kind: 'withdrawal', amountCents: 1_000_00 })],
    )
    expect(r.arsNetCents).toBe(10_000_00 - 3_000_00 + 5_000_00 - 1_000_00)
  })

  it('(e) with only dollars there is no peso figure and the dollars are flagged, never converted', () => {
    const r = recordedSavingsOfMonth(MONTH, [entry({ currency: 'USD', amountCents: 300_00 })], [])
    expect(r).toEqual({ arsNetCents: null, hasUsd: true })
  })

  it('(f) ignores other months, voided rows and the opening balance', () => {
    const r = recordedSavingsOfMonth(
      MONTH,
      [
        entry({ id: 'old', occurredOn: '2026-10-31' }),
        entry({ id: 'next', occurredOn: '2026-12-01' }),
        entry({ id: 'v', status: 'voided' }),
        entry({ id: 'o', kind: 'opening' }),
      ],
      [movement({ occurredOn: '2026-10-15' }), movement({ id: 'mv', status: 'voided' })],
    )
    expect(r.arsNetCents).toBeNull()
  })

  it('flags dollars saved in earlier months without counting them as this month', () => {
    const r = recordedSavingsOfMonth(MONTH, [entry({ currency: 'USD', occurredOn: '2026-08-01' })], [])
    expect(r).toEqual({ arsNetCents: null, hasUsd: true })
  })
})

describe('registeredSavingsBalanceArs', () => {
  it('is null, not zero, when nothing is recorded', () => {
    expect(registeredSavingsBalanceArs([], [])).toBeNull()
  })

  it('is null when there is only dollar or voided data', () => {
    const entries = [entry({ currency: 'USD', amountCents: 300_00 }), entry({ id: 'v', status: 'voided' })]
    expect(registeredSavingsBalanceArs(entries, [movement({ status: 'voided' })])).toBeNull()
  })

  it('adds free savings and goal movements, net of withdrawals, across months', () => {
    const r = registeredSavingsBalanceArs(
      [entry({}), entry({ id: 'old', occurredOn: '2026-09-02', amountCents: 4_000_00 }), entry({ id: 'w', kind: 'withdrawal', amountCents: 3_000_00 })],
      [movement({}), movement({ id: 'mw', kind: 'withdrawal', amountCents: 1_000_00 })],
    )
    expect(r).toBe(10_000_00 + 4_000_00 - 3_000_00 + 5_000_00 - 1_000_00)
  })

  it('returns 0 for a real zero balance', () => {
    const r = registeredSavingsBalanceArs([entry({}), entry({ id: 'w', kind: 'withdrawal', amountCents: 10_000_00 })], [])
    expect(r).toBe(0)
  })
})

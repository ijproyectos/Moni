import { makeAccount } from '@/features/accounts/domain/testing'
import type { ParseResponse } from '@/features/ai/domain/draft'
import { prepareDrafts } from './prepareDrafts'

const response = (accountId: string | null): ParseResponse =>
  ({
    movements: [
      {
        kind: 'expense',
        amountCents: 150_000,
        note: 'Café',
        occurredOn: '2026-12-01',
        categoryId: null,
        accountId,
        confidence: 0.9,
      },
    ],
    warnings: [],
  })

const cash = makeAccount({ id: 'cash' })
const visa = makeAccount({ id: 'visa', kind: 'credit_card' })
const old = makeAccount({ id: 'old', archivedAt: '2026-01-01T00:00:00Z' })

describe('prepareDrafts account', () => {
  it('uses the default account when the draft names none', () => {
    expect(prepareDrafts(response(null), [cash, visa], [], 'visa')[0]?.accountId).toBe('visa')
  })

  it('keeps the account the AI matched over the default', () => {
    expect(prepareDrafts(response('cash'), [cash, visa], [], 'visa')[0]?.accountId).toBe('cash')
  })

  it('without default: the only account, or empty among several', () => {
    expect(prepareDrafts(response(null), [cash], [])[0]?.accountId).toBe('cash')
    expect(prepareDrafts(response(null), [cash, visa], [])[0]?.accountId).toBe('')
  })

  it('ignores an archived or missing default', () => {
    expect(prepareDrafts(response(null), [old, cash, visa], [], 'old')[0]?.accountId).toBe('')
    expect(prepareDrafts(response(null), [cash, visa], [], 'gone')[0]?.accountId).toBe('')
  })
})

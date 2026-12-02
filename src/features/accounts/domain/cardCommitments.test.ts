import { commitmentOf, parseCardCommitments } from './cardCommitments'

describe('parseCardCommitments', () => {
  it('turns the view rows into cents and tolerates nulls', () => {
    const rows = parseCardCommitments([
      { account_id: 'a', scheduled_total: 1500.5, scheduled_count: 3, due_total: 500, due_count: 1 },
      { account_id: 'b', scheduled_total: null, scheduled_count: null, due_total: null, due_count: null },
    ])
    expect(rows).toEqual([
      { accountId: 'a', scheduledCents: 150_050, scheduledCount: 3, dueCents: 50_000, dueCount: 1 },
      { accountId: 'b', scheduledCents: 0, scheduledCount: 0, dueCents: 0, dueCount: 0 },
    ])
  })
})

describe('commitmentOf', () => {
  it('returns zeros without data or for an unknown card', () => {
    expect(commitmentOf(undefined, 'a').scheduledCents).toBe(0)
    expect(commitmentOf(new Map(), 'a').dueCount).toBe(0)
  })
})

import { listTransactions } from './transactionsRepository'

const query = vi.hoisted(() => {
  const q: Record<string, ReturnType<typeof vi.fn>> = {}
  return q
})
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ from: () => query }) }))

describe('listTransactions: scheduled installments are opt-in', () => {
  beforeEach(() => {
    for (const name of ['select', 'order', 'eq', 'in', 'gte', 'lte']) {
      query[name] = vi.fn().mockReturnValue(query)
    }
    query.then = undefined as never
    // The builder is awaited at the end: make it thenable with an empty result.
    Object.defineProperty(query, 'then', {
      configurable: true,
      value: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    })
  })

  it('reads posted rows only by default', async () => {
    await listTransactions({})
    expect(query.eq).toHaveBeenCalledWith('status', 'posted')
    expect(query.in).not.toHaveBeenCalledWith('status', expect.anything())
  })

  it('also reads scheduled rows with includeScheduled (never voided ones)', async () => {
    await listTransactions({ includeScheduled: true })
    expect(query.in).toHaveBeenCalledWith('status', ['posted', 'scheduled'])
    expect(query.eq).not.toHaveBeenCalledWith('status', 'posted')
  })
})

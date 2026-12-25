import { createTransaction, toTransaction, updateTransaction } from './transactionsRepository'

const sb = vi.hoisted(() => {
  const calls: { method: string; args: unknown[] }[] = []
  const builder: Record<string, unknown> = {}
  for (const m of ['insert', 'update', 'eq', 'select', 'single']) {
    builder[m] = (...args: unknown[]) => {
      calls.push({ method: m, args })
      return builder
    }
  }
  builder.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: null, error: null }).then(resolve)
  return { calls, from: vi.fn(() => builder) }
})
vi.mock('@/shared/lib/supabase', () => ({ supabase: null, getSupabase: () => ({ from: sb.from }) }))

const pesos = {
  kind: 'expense' as const,
  accountId: 'a1',
  categoryId: 'c1',
  amount: 2_700_000,
  occurredOn: '2026-10-10',
  note: 'Netflix',
}
const usd = { ...pesos, currency: 'USD' as const, fxRate: 1350, originalAmountCents: 2000 }
const payload = (method: string) => sb.calls.find((c) => c.method === method)?.args[0]

beforeEach(() => {
  sb.calls.length = 0
})

describe('movements in dollars (repository)', () => {
  it('insert in USD sends the peso amount and the three original fields', async () => {
    await createTransaction(usd)
    expect(payload('insert')).toMatchObject({
      amount: 27000,
      original_amount: 20,
      original_currency: 'USD',
      fx_rate: 1350,
    })
  })

  it('insert in pesos sends none of them', async () => {
    await createTransaction(pesos)
    const row = payload('insert') as Record<string, unknown>
    expect(row).not.toHaveProperty('original_amount')
    expect(row).not.toHaveProperty('original_currency')
    expect(row).not.toHaveProperty('fx_rate')
  })

  it('a half-filled original is never sent (same all-or-none rule as the database)', async () => {
    await createTransaction({ ...pesos, currency: 'USD', fxRate: 1350, originalAmountCents: null })
    expect(payload('insert')).not.toHaveProperty('fx_rate')
  })

  it('rounds the rate to the 4 decimals the column keeps', async () => {
    await createTransaction({ ...usd, fxRate: 1350.123456 })
    expect(payload('insert')).toMatchObject({ fx_rate: 1350.1235 })
  })

  it('update in USD rewrites the original', async () => {
    await updateTransaction('e1', usd)
    expect(payload('update')).toMatchObject({ original_amount: 20, original_currency: 'USD', fx_rate: 1350 })
  })

  it('update in pesos clears the original (null x3)', async () => {
    await updateTransaction('e1', pesos)
    expect(payload('update')).toMatchObject({ original_amount: null, original_currency: null, fx_rate: null })
  })

  it('toTransaction maps fx_rate to fxRate (null when absent)', () => {
    const base = { id: 'x', amount: '27000.00', occurred_on: '2026-10-10', created_at: '2026-10-10T00:00:00Z' }
    const withRate = toTransaction({ ...base, original_amount: '20.00', original_currency: 'USD', fx_rate: '1350.0000' } as never)
    expect(withRate).toMatchObject({ originalAmountCents: 2000, originalCurrency: 'USD', fxRate: 1350 })
    expect(toTransaction(base as never).fxRate).toBeNull()
  })
})

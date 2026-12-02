import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { accountKeys } from '@/features/accounts/api/queryKeys'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import { useConfirmDueInstallments, useConfirmInstallment } from './useCards'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return { invalidate, wrapper }
}

// Card overview, statements, plan views and card commitments live under accountKeys; month summaries, budgets, the daily
// allowance and the health inputs under dashboardKeys; every movement list under transactionKeys.
const invalidatedKeys = (spy: ReturnType<typeof setup>['invalidate']) =>
  spy.mock.calls.map((c) => c[0]?.queryKey)

describe('confirming installments refreshes every money screen', () => {
  beforeEach(() => rpc.mockReset())

  it('confirm one: calls the RPC and invalidates accounts, dashboard and transactions', async () => {
    rpc.mockResolvedValue({ data: { id: 't1', amount: 10, status: 'posted', planned_amount: null }, error: null })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useConfirmInstallment(), { wrapper })
    await act(() => result.current.mutateAsync({ transactionId: 't1', amountCents: 1_000 }))
    expect(rpc).toHaveBeenCalledWith('confirm_installment', { p_transaction_id: 't1', p_amount: 10 })
    const keys = invalidatedKeys(invalidate)
    expect(keys).toContainEqual(accountKeys.all('u1'))
    expect(keys).toContainEqual(dashboardKeys.all('u1'))
    expect(keys).toContainEqual(transactionKeys.all('u1'))
  })

  it('confirm all due: invalidates the same and resolves the count', async () => {
    rpc.mockResolvedValue({ data: 4, error: null })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useConfirmDueInstallments(), { wrapper })
    let count: number | undefined
    await act(async () => {
      count = await result.current.mutateAsync(null)
    })
    expect(count).toBe(4)
    expect(rpc).toHaveBeenCalledWith('confirm_due_installments', { p_plan_id: null })
    expect(invalidatedKeys(invalidate)).toContainEqual(accountKeys.all('u1'))
  })

  it('a failed confirmation invalidates nothing', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('installment_not_due') })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useConfirmInstallment(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ transactionId: 't1', amountCents: null }).catch(() => undefined)
    })
    expect(invalidate).not.toHaveBeenCalled()
  })
})

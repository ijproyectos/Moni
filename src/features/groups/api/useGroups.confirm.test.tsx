import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { accountKeys } from '@/features/accounts/api/queryKeys'
import { dashboardKeys } from '@/features/dashboard/api/queryKeys'
import { transactionKeys } from '@/features/transactions/api/queryKeys'
import { groupKeys } from './queryKeys'
import { useConfirmOccurrence } from './useGroups'

const USER = 'user-1'
const repo = vi.hoisted(() => ({ confirmRecurringOccurrence: vi.fn() }))
vi.mock('./groupsRepository', () => repo)
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: USER } }) }))

describe('useConfirmOccurrence', () => {
  it('sends the payer account and refreshes the group, balances, Home and movements', async () => {
    repo.confirmRecurringOccurrence.mockResolvedValue('exp1')
    const client = new QueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useConfirmOccurrence('g1'), { wrapper })
    await act(() => result.current.mutateAsync({ occurrenceId: 'o1', amountCents: null, payerAccountId: 'acc1' }))
    expect(repo.confirmRecurringOccurrence).toHaveBeenCalledWith('o1', null, 'acc1')
    const keys = spy.mock.calls.map((c) => c[0]?.queryKey)
    for (const key of [
      groupKeys.recurring(USER, 'g1'),
      groupKeys.occurrences(USER, 'g1'),
      accountKeys.all(USER),
      dashboardKeys.all(USER),
      transactionKeys.all(USER),
    ]) {
      expect(keys).toContainEqual(key)
    }
  })

  it('without an account (group screen) it keeps sending none', async () => {
    repo.confirmRecurringOccurrence.mockResolvedValue('exp1')
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useConfirmOccurrence('g1'), { wrapper })
    await act(() => result.current.mutateAsync({ occurrenceId: 'o1', amountCents: null }))
    expect(repo.confirmRecurringOccurrence).toHaveBeenCalledWith('o1', null, null)
  })
})

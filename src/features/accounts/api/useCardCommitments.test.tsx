import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { useCardCommitments } from './useCardCommitments'

const from = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ from }) }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useCardCommitments', () => {
  beforeEach(() => from.mockReset())

  it('reads the view and indexes it by card', async () => {
    from.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        data: [{ account_id: 'c1', scheduled_total: 300, scheduled_count: 3, due_total: 100, due_count: 1 }],
        error: null,
      }),
    })
    const { result } = renderHook(() => useCardCommitments(), { wrapper })
    await waitFor(() => expect(result.current.byAccount.size).toBe(1))
    expect(from).toHaveBeenCalledWith('card_scheduled_commitments')
    expect(result.current.byAccount.get('c1')).toMatchObject({ scheduledCents: 30_000, dueCount: 1 })
  })

  it('falls back to no commitments when the view is not there (older database)', async () => {
    from.mockReturnValue({
      select: vi.fn().mockResolvedValue({ data: null, error: new Error('relation does not exist') }),
    })
    const { result } = renderHook(() => useCardCommitments(), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.byAccount.size).toBe(0)
  })
})

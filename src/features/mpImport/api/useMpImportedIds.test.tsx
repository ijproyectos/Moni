import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { useMpImportedIds } from './useMpImport'

const list = vi.hoisted(() => vi.fn())
const auth = vi.hoisted(() => ({ user: { id: 'u1' } as { id: string } | null }))
vi.mock('./mpImportRepository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mpImportRepository')>()),
  listMpImportedTransactionIds: list,
}))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: auth.user }) }))

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

describe('useMpImportedIds', () => {
  beforeEach(() => {
    list.mockReset()
    auth.user = { id: 'u1' }
  })

  it('is an empty set while loading, then the ids', async () => {
    list.mockResolvedValue(new Set(['a']))
    const { result } = renderHook(() => useMpImportedIds(), { wrapper })
    expect(result.current.size).toBe(0)
    await waitFor(() => expect(result.current.has('a')).toBe(true))
  })

  it('stays empty on error and does not query without a user', async () => {
    list.mockRejectedValue(new Error('x'))
    const { result } = renderHook(() => useMpImportedIds(), { wrapper })
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(result.current.size).toBe(0)
    list.mockClear()
    auth.user = null
    renderHook(() => useMpImportedIds(), { wrapper })
    expect(list).not.toHaveBeenCalled()
  })
})

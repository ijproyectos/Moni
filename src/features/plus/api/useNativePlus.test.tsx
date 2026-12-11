import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { NATIVE_ACTIVATION_POLL_MS, NATIVE_ACTIVATION_TIMEOUT_MS, useNativeActivation } from './useNativePlus'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } }))
vi.mock('./revenueCat', () => ({}))

const FUTURE = new Date(Date.now() + 20 * 86_400_000).toISOString()

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => useNativeActivation(), { wrapper })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('useNativeActivation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    rpc.mockReset()
    rpc.mockResolvedValue({ data: null, error: null })
  })
  afterEach(() => vi.useRealTimers())

  it('stays idle until a purchase begins', async () => {
    const { result } = setup()
    await advance(NATIVE_ACTIVATION_POLL_MS * 3)
    expect(result.current.phase).toBe('idle')
  })

  it('polls the Plus status and goes idle once the person is Plus', async () => {
    const { result } = setup()
    await advance(0)
    const initialCalls = rpc.mock.calls.length
    act(() => result.current.begin())
    expect(result.current.phase).toBe('activating')
    await advance(NATIVE_ACTIVATION_POLL_MS)
    expect(rpc.mock.calls.length).toBeGreaterThan(initialCalls)
    rpc.mockResolvedValue({ data: FUTURE, error: null })
    await advance(NATIVE_ACTIVATION_POLL_MS + 10)
    expect(result.current.phase).toBe('idle')
    const settled = rpc.mock.calls.length
    await advance(NATIVE_ACTIVATION_POLL_MS * 5)
    expect(rpc.mock.calls.length).toBe(settled)
  })

  it('gives up with "delayed" after the timeout and stops polling', async () => {
    const { result } = setup()
    await advance(0)
    act(() => result.current.begin())
    await advance(NATIVE_ACTIVATION_TIMEOUT_MS)
    expect(result.current.phase).toBe('delayed')
    const settled = rpc.mock.calls.length
    await advance(NATIVE_ACTIVATION_POLL_MS * 5)
    expect(rpc.mock.calls.length).toBe(settled)
  })

  it('clears its timers on unmount', async () => {
    const { result, unmount } = setup()
    await advance(0)
    act(() => result.current.begin())
    unmount()
    const settled = rpc.mock.calls.length
    await advance(NATIVE_ACTIVATION_TIMEOUT_MS)
    expect(rpc.mock.calls.length).toBe(settled)
  })
})

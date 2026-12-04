import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { CenterPrefs } from '../api/centerRepository'
import { useCenterPrefs } from './useNotificationCenter'

const m = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc: m.rpc }) }))
vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

const row = { expense_added_push: true, center_payments_due: true, center_price_changes: true, center_budgets: true, mp_import_push: true }

const current = (prefs: CenterPrefs | undefined): CenterPrefs => {
  if (!prefs) throw new Error('prefs not loaded')
  return prefs
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useCenterPrefs(), { wrapper })
}

describe('useCenterPrefs Mercado Pago switch', () => {
  beforeEach(() => m.rpc.mockReset())

  it('updates optimistically and sends p_mp_import_push', async () => {
    m.rpc.mockImplementation(async (name: string) => (name === 'get_my_notice_prefs_extra' ? { data: [row], error: null } : { error: null }))
    const { result } = setup()
    await waitFor(() => expect(result.current.prefs?.mpImportPush).toBe(true))
    act(() => result.current.saveMpImport.mutate({ ...current(result.current.prefs), mpImportPush: false }))
    await waitFor(() => expect(m.rpc).toHaveBeenCalledWith('set_notice_prefs_extra', expect.objectContaining({ p_mp_import_push: false, p_center_budgets: true })))
  })

  it('rolls back to the previous value when saving fails', async () => {
    m.rpc.mockImplementation(async (name: string) => (name === 'get_my_notice_prefs_extra' ? { data: [row], error: null } : { error: new Error('nope') }))
    const { result } = setup()
    await waitFor(() => expect(result.current.prefs?.mpImportPush).toBe(true))
    act(() => result.current.saveMpImport.mutate({ ...current(result.current.prefs), mpImportPush: false }))
    await waitFor(() => expect(result.current.saveMpImport.isError).toBe(true))
    await waitFor(() => expect(result.current.prefs?.mpImportPush).toBe(true))
  })

  it('the other switches do not send p_mp_import_push', async () => {
    m.rpc.mockImplementation(async (name: string) => (name === 'get_my_notice_prefs_extra' ? { data: [row], error: null } : { error: null }))
    const { result } = setup()
    await waitFor(() => expect(result.current.prefs).toBeDefined())
    act(() => result.current.save.mutate({ ...current(result.current.prefs), budgets: false }))
    await waitFor(() => expect(m.rpc).toHaveBeenCalledWith('set_notice_prefs_extra', expect.anything()))
    const args = m.rpc.mock.calls.find((c) => c[0] === 'set_notice_prefs_extra')?.[1]
    expect(args).toEqual({ p_expense_added_push: true, p_center_payments_due: true, p_center_price_changes: true, p_center_budgets: false })
  })
})

import { onlineManager } from '@tanstack/react-query'
import { OfflineError } from '@/shared/lib/offline'
import { listPendingWalletFxChoices, PENDING_FX_LIMIT, resolveWalletFxChoice } from './walletFxRepository'

const rpc = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc, from }) }))

function mockList(result: { data: unknown; error: unknown }) {
  const limit = vi.fn().mockResolvedValue(result)
  const order = vi.fn(() => ({ limit }))
  const eq = vi.fn(() => ({ order }))
  const select = vi.fn(() => ({ eq }))
  from.mockReturnValue({ select })
  return { select, eq, order, limit }
}

describe('walletFx repository', () => {
  beforeEach(() => {
    rpc.mockReset()
    from.mockReset()
  })
  afterEach(() => onlineManager.setOnline(true))

  it('lists the pending choices, newest first', async () => {
    const chain = mockList({
      data: [
        {
          id: 'ch1',
          transaction_id: 'tx1',
          merchant: 'Padaria',
          original_currency: 'BRL',
          original_amount: 42.5,
          usd_amount: 8.5,
          fx_rate_ars_per_usd: 1500,
          ars_amount: 12750,
          status: 'pending',
          created_at: '2026-12-08T15:00:00Z',
        },
      ],
      error: null,
    })
    await expect(listPendingWalletFxChoices()).resolves.toMatchObject([{ id: 'ch1', usdCents: 850 }])
    expect(from).toHaveBeenCalledWith('wallet_fx_choices')
    expect(chain.eq).toHaveBeenCalledWith('status', 'pending')
    expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(chain.limit).toHaveBeenCalledWith(PENDING_FX_LIMIT)
  })

  it('shows nothing while the migration is not applied', async () => {
    mockList({ data: null, error: { code: 'PGRST205' } })
    await expect(listPendingWalletFxChoices()).resolves.toEqual([])
  })

  it('surfaces any other error', async () => {
    const error = { code: 'XX000' }
    mockList({ data: null, error })
    await expect(listPendingWalletFxChoices()).rejects.toBe(error)
  })

  it.each(['usd', 'pesos'] as const)('resolves with %s through the RPC', async (choice) => {
    rpc.mockResolvedValue({ data: { status: 'resolved' }, error: null })
    await resolveWalletFxChoice('ch1', choice)
    expect(rpc).toHaveBeenCalledWith('resolve_wallet_fx_choice', { p_choice_id: 'ch1', p_choice: choice })
  })

  it('surfaces the RPC error and refuses offline', async () => {
    const error = { message: 'fx_movement_changed' }
    rpc.mockResolvedValue({ data: null, error })
    await expect(resolveWalletFxChoice('ch1', 'usd')).rejects.toBe(error)
    rpc.mockReset()
    onlineManager.setOnline(false)
    await expect(resolveWalletFxChoice('ch1', 'usd')).rejects.toBeInstanceOf(OfflineError)
    expect(rpc).not.toHaveBeenCalled()
  })
})

import { onlineManager } from '@tanstack/react-query'
import { OfflineError } from '@/shared/lib/offline'
import { listWalletPendingPayments, resolveWalletPendingPayment } from './walletPendingRepository'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))

describe('walletPending repository', () => {
  beforeEach(() => rpc.mockReset())
  afterEach(() => onlineManager.setOnline(true))

  it('lists the pending payments through the RPC', async () => {
    rpc.mockResolvedValue({
      data: [{ id: 'p1', amount: 1200, merchant: 'Netflix', card: 'Cocos', received_at: '2026-12-08T15:00:00Z' }],
      error: null,
    })
    await expect(listWalletPendingPayments()).resolves.toMatchObject([{ id: 'p1', amountCents: 120_000, card: 'Cocos' }])
    expect(rpc).toHaveBeenCalledWith('list_wallet_pending_payments')
  })

  it.each(['PGRST202', '42883', 'PGRST205'])('shows nothing while the migration is not applied (%s)', async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code } })
    await expect(listWalletPendingPayments()).resolves.toEqual([])
  })

  it('surfaces any other error', async () => {
    const error = { code: 'XX000' }
    rpc.mockResolvedValue({ data: null, error })
    await expect(listWalletPendingPayments()).rejects.toBe(error)
  })

  it('creates the account and posts the payment', async () => {
    rpc.mockResolvedValue({ data: { status: 'resolved' }, error: null })
    await resolveWalletPendingPayment('p1', { action: 'create_account' })
    expect(rpc).toHaveBeenCalledWith('resolve_wallet_pending_payment', { p_id: 'p1', p_action: 'create_account' })
  })

  it('posts on the chosen account', async () => {
    rpc.mockResolvedValue({ data: { status: 'resolved' }, error: null })
    await resolveWalletPendingPayment('p1', { action: 'use_account', accountId: 'a1' })
    expect(rpc).toHaveBeenCalledWith('resolve_wallet_pending_payment', {
      p_id: 'p1',
      p_action: 'use_account',
      p_account_id: 'a1',
    })
  })

  it('dismisses', async () => {
    rpc.mockResolvedValue({ data: { status: 'dismissed' }, error: null })
    await resolveWalletPendingPayment('p1', { action: 'dismiss' })
    expect(rpc).toHaveBeenCalledWith('resolve_wallet_pending_payment', { p_id: 'p1', p_action: 'dismiss' })
  })

  it('surfaces the RPC error and refuses offline', async () => {
    const error = { message: 'no_category' }
    rpc.mockResolvedValue({ data: null, error })
    await expect(resolveWalletPendingPayment('p1', { action: 'dismiss' })).rejects.toBe(error)
    rpc.mockReset()
    onlineManager.setOnline(false)
    await expect(resolveWalletPendingPayment('p1', { action: 'dismiss' })).rejects.toBeInstanceOf(OfflineError)
    expect(rpc).not.toHaveBeenCalled()
  })
})

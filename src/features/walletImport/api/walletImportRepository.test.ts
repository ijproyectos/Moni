import { onlineManager } from '@tanstack/react-query'
import { OfflineError } from '@/shared/lib/offline'
import {
  createWalletToken,
  getWalletStatus,
  listRecentWalletImports,
  revokeWalletToken,
  setWalletDefaultAccount,
} from './walletImportRepository'

const rpc = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc, from }) }))

describe('walletImport repository', () => {
  beforeEach(() => {
    rpc.mockReset()
    from.mockReset()
  })
  afterEach(() => onlineManager.setOnline(true))

  it('reads the status through its RPC', async () => {
    rpc.mockResolvedValue({ data: { enabled: true, imported_30d: 2 }, error: null })
    await expect(getWalletStatus()).resolves.toMatchObject({ enabled: true, imported30d: 2 })
    expect(rpc).toHaveBeenCalledWith('get_wallet_import_status')
  })

  it('returns the plaintext token from create_wallet_token and rejects an empty answer', async () => {
    rpc.mockResolvedValue({ data: 'tok_123', error: null })
    await expect(createWalletToken()).resolves.toBe('tok_123')
    expect(rpc).toHaveBeenCalledWith('create_wallet_token')
    rpc.mockResolvedValue({ data: null, error: null })
    await expect(createWalletToken()).rejects.toThrow()
  })

  it('revokes and sets the default account with the RPC arguments', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await revokeWalletToken()
    expect(rpc).toHaveBeenLastCalledWith('revoke_wallet_token')
    await setWalletDefaultAccount('a1')
    expect(rpc).toHaveBeenLastCalledWith('set_wallet_default_account', { p_account_id: 'a1' })
    await setWalletDefaultAccount(null)
    expect(rpc).toHaveBeenLastCalledWith('set_wallet_default_account', { p_account_id: null })
  })

  it('surfaces the RPC error', async () => {
    const error = { message: 'account_archived' }
    rpc.mockResolvedValue({ data: null, error })
    await expect(setWalletDefaultAccount('a1')).rejects.toBe(error)
  })

  it.each([
    ['create', () => createWalletToken()],
    ['revoke', () => revokeWalletToken()],
    ['default account', () => setWalletDefaultAccount('a1')],
  ])('%s refuses offline before any request', async (_name, run) => {
    onlineManager.setOnline(false)
    await expect(run()).rejects.toBeInstanceOf(OfflineError)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('lists the last 10 imports, newest first', async () => {
    const limit = vi.fn().mockResolvedValue({
      data: [{ id: 'w1', outcome: 'duplicate', amount: 10, received_at: '2026-12-01T12:00:00Z' }],
      error: null,
    })
    const order = vi.fn(() => ({ limit }))
    const select = vi.fn(() => ({ order }))
    from.mockReturnValue({ select })
    await expect(listRecentWalletImports()).resolves.toMatchObject([{ id: 'w1', outcome: 'duplicate', cents: 1000 }])
    expect(from).toHaveBeenCalledWith('wallet_imports')
    expect(select).toHaveBeenCalledWith('id, transaction_id, amount, merchant, card, outcome, reason, received_at')
    expect(order).toHaveBeenCalledWith('received_at', { ascending: false })
    expect(limit).toHaveBeenCalledWith(10)
  })
})

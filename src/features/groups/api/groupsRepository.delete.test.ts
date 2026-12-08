import { toUserMessage } from '@/shared/lib/errors'
import { isOpenBalancesError } from '../domain/groupDeletion'
import { deleteGroupForAll } from './groupsRepository'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))

describe('deleteGroupForAll', () => {
  beforeEach(() => rpc.mockReset())

  it('calls delete_group_for_all with the name and the explicit acceptance of the open balances', async () => {
    rpc.mockResolvedValue({ data: { status: 'archived', open_balances: 2, notified: 2 }, error: null })
    await deleteGroupForAll('g1', 'Depto', true)
    expect(rpc).toHaveBeenCalledWith('delete_group_for_all', {
      p_group: 'g1',
      p_name_confirmation: 'Depto',
      p_accept_open_balances: true,
    })
  })

  it('throws the server error so the sheet can map it', async () => {
    const error = { code: '23514', message: 'group_has_open_balances' }
    rpc.mockResolvedValue({ data: null, error })
    await expect(deleteGroupForAll('g1', 'Depto', false)).rejects.toBe(error)
    expect(isOpenBalancesError(error)).toBe(true)
  })

  it('other refusals keep their usual messages', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'not_group_admin' } })
    const error: unknown = await deleteGroupForAll('g1', 'Depto', true).catch((e: unknown) => e)
    expect(isOpenBalancesError(error)).toBe(false)
    expect(toUserMessage(error)).toMatch(/administradores/)
    expect(toUserMessage({ code: '23514', message: 'open_payment_reports' })).toMatch(/pagos sin confirmar/)
  })
})

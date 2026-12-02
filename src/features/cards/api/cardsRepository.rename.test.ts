import { renameInstallmentPlan } from './cardsRepository'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }))

describe('renameInstallmentPlan', () => {
  beforeEach(() => rpc.mockReset())

  it('calls the RPC with the trimmed name and returns the stored one', async () => {
    rpc.mockResolvedValue({ data: 'Heladera Samsung', error: null })
    await expect(renameInstallmentPlan('p1', '  Heladera Samsung ')).resolves.toBe('Heladera Samsung')
    expect(rpc).toHaveBeenCalledWith('rename_installment_plan', {
      p_plan_id: 'p1',
      p_description: 'Heladera Samsung',
    })
  })

  it('refuses an empty or too long name before reaching the database', async () => {
    await expect(renameInstallmentPlan('p1', '   ')).rejects.toThrow()
    await expect(renameInstallmentPlan('p1', 'x'.repeat(81))).rejects.toThrow()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('throws the database error', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('plan_voided') })
    await expect(renameInstallmentPlan('p1', 'Nuevo')).rejects.toThrow('plan_voided')
  })

  it('rejects an answer that is not text', async () => {
    rpc.mockResolvedValue({ data: 3, error: null })
    await expect(renameInstallmentPlan('p1', 'Nuevo')).rejects.toThrow()
  })
})

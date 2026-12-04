import { getCenterPrefs, parseCenterPrefs, setCenterPrefs, type CenterPrefs } from './centerRepository'

const sb = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/shared/lib/supabase', () => ({ getSupabase: () => ({ rpc: sb.rpc }) }))

const full: CenterPrefs = { expenseAddedPush: true, paymentsDue: false, priceChanges: true, budgets: false, mpImportPush: true }

describe('center preferences repository', () => {
  beforeEach(() => sb.rpc.mockReset())

  it('parses a row with mp_import_push', () => {
    const row = { expense_added_push: true, center_payments_due: false, center_price_changes: true, center_budgets: false, mp_import_push: false }
    expect(parseCenterPrefs(row)).toEqual({ ...full, mpImportPush: false })
  })

  it('parses a row without mp_import_push as on (older server)', () => {
    const row = { expense_added_push: true, center_payments_due: false, center_price_changes: true, center_budgets: false }
    expect(parseCenterPrefs(row)).toEqual(full)
  })

  it('getCenterPrefs reads the first row and defaults to all on without rows', async () => {
    sb.rpc.mockResolvedValueOnce({ data: [{ expense_added_push: false, center_payments_due: true, center_price_changes: true, center_budgets: true }], error: null })
    expect((await getCenterPrefs()).expenseAddedPush).toBe(false)
    sb.rpc.mockResolvedValueOnce({ data: [], error: null })
    expect(await getCenterPrefs()).toEqual({ expenseAddedPush: true, paymentsDue: true, priceChanges: true, budgets: true, mpImportPush: true })
  })

  it('other switches send their four values without p_mp_import_push', async () => {
    sb.rpc.mockResolvedValue({ error: null })
    await setCenterPrefs(full)
    expect(sb.rpc).toHaveBeenCalledWith('set_notice_prefs_extra', {
      p_expense_added_push: true,
      p_center_payments_due: false,
      p_center_price_changes: true,
      p_center_budgets: false,
    })
  })

  it('the Mercado Pago switch sends p_mp_import_push and keeps the other four', async () => {
    sb.rpc.mockResolvedValue({ error: null })
    await setCenterPrefs({ ...full, mpImportPush: false }, { sendMpImportPush: true })
    expect(sb.rpc).toHaveBeenCalledWith('set_notice_prefs_extra', {
      p_expense_added_push: true,
      p_center_payments_due: false,
      p_center_price_changes: true,
      p_center_budgets: false,
      p_mp_import_push: false,
    })
  })

  it('throws when the RPC fails', async () => {
    sb.rpc.mockResolvedValue({ error: new Error('boom') })
    await expect(setCenterPrefs(full, { sendMpImportPush: true })).rejects.toThrow('boom')
  })
})

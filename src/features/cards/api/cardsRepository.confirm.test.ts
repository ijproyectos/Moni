import { confirmDueInstallments, confirmInstallment, listInstallmentPlanRows } from './cardsRepository'

const rpc = vi.hoisted(() => vi.fn())
const planQuery = vi.hoisted(() => ({
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
}))
const txQuery = vi.hoisted(() => ({
  select: vi.fn(),
  not: vi.fn(),
  in: vi.fn(),
}))
vi.mock('@/shared/lib/supabase', () => ({
  getSupabase: () => ({
    rpc,
    from: (table: string) => (table === 'installment_plans' ? planQuery : txQuery),
  }),
}))

describe('confirmInstallment', () => {
  beforeEach(() => rpc.mockReset())

  it('sends the corrected amount in pesos and parses the answer into cents', async () => {
    rpc.mockResolvedValue({
      data: { id: 't1', amount: 71500.5, status: 'posted', planned_amount: 70000 },
      error: null,
    })
    await expect(confirmInstallment('t1', 71_500_50)).resolves.toEqual({
      id: 't1',
      amountCents: 71_500_50,
      plannedAmountCents: 70_000_00,
    })
    expect(rpc).toHaveBeenCalledWith('confirm_installment', { p_transaction_id: 't1', p_amount: 71500.5 })
  })

  it('sends null to keep the registered amount', async () => {
    rpc.mockResolvedValue({ data: { id: 't1', amount: 70000, status: 'posted', planned_amount: null }, error: null })
    const result = await confirmInstallment('t1', null)
    expect(rpc).toHaveBeenCalledWith('confirm_installment', { p_transaction_id: 't1', p_amount: null })
    expect(result.plannedAmountCents).toBeNull()
  })

  it('throws the database error (installment_not_due, plan_voided...)', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('installment_not_due') })
    await expect(confirmInstallment('t1', null)).rejects.toThrow('installment_not_due')
  })

  it('rejects an answer that is not the expected object', async () => {
    rpc.mockResolvedValue({ data: 3, error: null })
    await expect(confirmInstallment('t1', null)).rejects.toThrow()
  })
})

describe('confirmDueInstallments', () => {
  beforeEach(() => rpc.mockReset())

  it('confirms every due installment, or the ones of one plan, and returns the count', async () => {
    rpc.mockResolvedValue({ data: 3, error: null })
    await expect(confirmDueInstallments()).resolves.toBe(3)
    expect(rpc).toHaveBeenLastCalledWith('confirm_due_installments', { p_plan_id: null })
    await confirmDueInstallments('p1')
    expect(rpc).toHaveBeenLastCalledWith('confirm_due_installments', { p_plan_id: 'p1' })
  })

  it('counts zero when the database returns nothing, and throws its error', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await expect(confirmDueInstallments()).resolves.toBe(0)
    rpc.mockResolvedValue({ data: null, error: new Error('plan_not_found') })
    await expect(confirmDueInstallments('x')).rejects.toThrow('plan_not_found')
  })
})

describe('listInstallmentPlanRows', () => {
  beforeEach(() => {
    planQuery.select.mockReset().mockReturnValue(planQuery)
    planQuery.eq.mockReset().mockReturnValue(planQuery)
    planQuery.order.mockReset().mockResolvedValue({
      data: [
        { id: 'p1', account_id: 'c', description: 'TV', total_amount: 300, installments_count: 3, first_number: 1 },
      ],
      error: null,
    })
    txQuery.select.mockReset().mockReturnValue(txQuery)
    txQuery.not.mockReset().mockReturnValue(txQuery)
    txQuery.in.mockReset().mockResolvedValue({
      data: [
        { id: 't1', installment_plan_id: 'p1', installment_number: 1, amount: 100, occurred_on: '2026-11-15', status: 'posted' },
        { id: 't2', installment_plan_id: 'p1', installment_number: 2, amount: 100, occurred_on: '2026-12-15', status: 'scheduled' },
        { id: 't3', installment_plan_id: 'p1', installment_number: 3, amount: 100, occurred_on: '2027-01-15', status: 'voided' },
      ],
      error: null,
    })
  })

  it('reads confirmed and scheduled rows (never voided) and keeps the status and id of each', async () => {
    const { installments } = await listInstallmentPlanRows()
    expect(txQuery.in).toHaveBeenCalledWith('status', ['posted', 'scheduled'])
    expect(installments.map((r) => [r.transactionId, r.status, r.amountCents])).toEqual([
      ['t1', 'posted', 100_00],
      ['t2', 'scheduled', 100_00],
    ])
  })
})

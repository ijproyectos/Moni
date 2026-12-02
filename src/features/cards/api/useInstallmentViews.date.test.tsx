import { renderHook } from '@testing-library/react'
import { useInstallmentViews } from './useInstallmentViews'

const rows = {
  plans: [{ id: 'p1', accountId: 'c1', description: 'TV', totalCents: 300_00, count: 3, firstNumber: 1 }],
  installments: [
    { transactionId: 't1', planId: 'p1', number: 1, amountCents: 100_00, closingOn: '2026-10-15', status: 'posted' as const },
    { transactionId: 't2', planId: 'p1', number: 2, amountCents: 100_00, closingOn: '2026-11-15', status: 'scheduled' as const },
  ],
}
vi.mock('./useCards', () => ({ useInstallmentPlanRows: () => ({ data: rows, isLoading: false, isError: false }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [{ id: 'c1', dueDay: 25 }] }) }))

describe('installment views decide "due" with the Argentina date, not the device date', () => {
  const originalTz = process.env.TZ
  beforeEach(() => {
    // Device far ahead of Argentina: Auckland is UTC+13.
    process.env.TZ = 'Pacific/Auckland'
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  it('is not due before Argentina midnight even if the device is already on the closing day', () => {
    vi.setSystemTime(new Date('2026-11-15T01:30:00Z')) // Argentina 14 Nov 22:30, Auckland 15 Nov 14:30
    expect(new Date().getDate()).toBe(15) // the device really is a day ahead
    const { result } = renderHook(() => useInstallmentViews())
    expect(result.current.dueCount).toBe(0)
    expect(result.current.views[0]?.nextDue).toBeNull()
  })

  it('is due once Argentina reaches the closing day', () => {
    vi.setSystemTime(new Date('2026-11-15T03:00:00Z')) // Argentina 15 Nov 00:00
    const { result } = renderHook(() => useInstallmentViews())
    expect(result.current.dueCount).toBe(1)
    expect(result.current.views[0]?.nextDue?.transactionId).toBe('t2')
  })

  it('still due while the device is already behind Argentina... never the other way round', () => {
    process.env.TZ = 'Pacific/Pago_Pago' // UTC-11: behind Argentina
    vi.setSystemTime(new Date('2026-11-15T03:00:00Z')) // Argentina 15 Nov, Pago Pago 14 Nov 16:00
    expect(new Date().getDate()).toBe(14)
    const { result } = renderHook(() => useInstallmentViews())
    expect(result.current.dueCount).toBe(1)
  })
})

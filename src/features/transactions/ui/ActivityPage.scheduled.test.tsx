import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { addDays, todayIso } from '@/shared/lib/month'
import { makeTransaction } from '../domain/testing'
import { ActivityPage } from './ActivityPage'

const today = todayIso()
const confirmOne = vi.hoisted(() => vi.fn().mockResolvedValue({}))
const useTransactionsSpy = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ show: vi.fn() }))

const rows = [
  makeTransaction({ id: 'exp', note: 'Cena', amountCents: 2_200_00, occurredOn: today }),
  // Statement closed yesterday and not confirmed: ready to confirm, not spent.
  makeTransaction({
    id: 'due',
    note: 'Heladera',
    amountCents: 70_000_00,
    occurredOn: addDays(today, -1),
    statementClosingOn: addDays(today, -1),
    installmentPlanId: 'plan-1',
    installmentNumber: 3,
    installmentsTotal: 6,
    status: 'scheduled',
  }),
  makeTransaction({
    id: 'later',
    note: 'Heladera',
    amountCents: 70_000_00,
    occurredOn: '2999-12-25',
    statementClosingOn: '2999-12-25',
    installmentPlanId: 'plan-1',
    installmentNumber: 4,
    installmentsTotal: 6,
    status: 'scheduled',
  }),
]

vi.mock('@/features/dashboard/api/useMonthSummary', () => ({
  useMonthSummary: () => ({ data: undefined }),
}))
vi.mock('../api/useTransactions', () => ({
  useTransactions: (filters: unknown) => {
    useTransactionsSpy(filters)
    return { isLoading: false, isError: false, data: rows }
  },
  useTransfers: () => ({ isLoading: false, isError: false, data: [] }),
  useVoidTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVoidTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/cards/api/useCards', () => ({
  useVoidInstallmentPlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useConfirmInstallment: () => ({ mutateAsync: confirmOne, isPending: false }),
}))
vi.mock('@/shared/ui/toastContext', () => ({ useToast: () => toast }))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/groups/api/useGroups', () => ({ useMyGroups: () => ({ data: [] }) }))
vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: [] }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [] }) }))

function setup() {
  render(
    <MemoryRouter>
      <ActivityPage />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const mpIds = vi.hoisted(() => ({ ids: new Set<string>() }))
vi.mock('@/features/mpImport/api/useMpImport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/mpImport/api/useMpImport')>()),
  useMpImportedIds: () => mpIds.ids,
}))

describe('Activity: scheduled installments', () => {
  beforeEach(() => {
    confirmOne.mockClear()
    toast.show.mockClear()
    useTransactionsSpy.mockClear()
  })

  it('asks for the scheduled rows explicitly', () => {
    setup()
    expect(useTransactionsSpy).toHaveBeenCalledWith({ includeScheduled: true })
  })

  it('labels a due one "por confirmar" and a later one "programada", and never sums them as spending', () => {
    setup()
    expect(screen.getByText(/^Cuota 3\/6 · por confirmar · cierra el/)).toBeInTheDocument()
    expect(screen.getByText(/^Cuota 4\/6 · programada · cierra el/)).toBeInTheDocument()
    // Each day that holds only scheduled installments is labelled, not summed as spending.
    expect(screen.getAllByText('Programado -$70.000')).toHaveLength(2)
  })

  it('offers "Confirmar" only for the one whose statement closed, prefilled with its amount', async () => {
    const user = setup()
    expect(screen.getAllByRole('button', { name: /^Confirmar /})).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Confirmar Heladera cuota 3/6' }))
    expect(screen.getByLabelText('Monto de la cuota')).toHaveValue('70.000')
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(confirmOne).toHaveBeenCalledWith({ transactionId: 'due', amountCents: null })
    expect(toast.show).toHaveBeenCalledWith('Cuota confirmada')
  })
})

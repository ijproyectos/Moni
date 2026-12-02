import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { InstallmentsPanel } from './InstallmentsPanel'

const rename = vi.hoisted(() => vi.fn())
const voidPlan = vi.hoisted(() => vi.fn().mockResolvedValue(1))
const confirmOne = vi.hoisted(() => vi.fn().mockResolvedValue({}))
const confirmAll = vi.hoisted(() => vi.fn().mockResolvedValue(2))
const plan = vi.hoisted(() => ({
  dueCount: 0,
  scheduledCount: 0,
  nextDue: null as null | { transactionId: string; number: number; amountCents: number; closingOn: string },
}))
const toast = vi.hoisted(() => ({ show: vi.fn() }))

vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({ data: [{ id: 'card1', name: 'Visa', dueDay: 5 }] }),
}))
vi.mock('@/shared/ui/toastContext', () => ({ useToast: () => toast }))
vi.mock('../api/useCards', () => ({
  useConfirmInstallment: () => ({ mutateAsync: confirmOne, isPending: false }),
  useConfirmDueInstallments: () => ({ mutateAsync: confirmAll, isPending: false }),
  useVoidInstallmentPlan: () => ({ mutateAsync: voidPlan, isPending: false }),
  useRenameInstallmentPlan: () => ({ mutateAsync: rename, isPending: false }),
}))
vi.mock('../api/useInstallmentViews', () => ({
  useInstallmentViews: () => ({
    isLoading: false,
    isError: false,
    monthlyCents: 100_000,
    dueCount: plan.dueCount,
    dueCents: plan.dueCount * 100_000,
    views: [
      {
        id: 'plan1',
        accountId: 'card1',
        description: 'Heladera',
        count: 6,
        paid: 2,
        installmentCents: 100_000,
        remainingCents: 400_000,
        endsOn: '2027-05-05',
        dueCount: plan.dueCount,
        scheduledCount: plan.scheduledCount,
        nextDue: plan.nextDue,
      },
    ],
  }),
}))

function setup() {
  render(
    <MemoryRouter>
      <InstallmentsPanel />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('InstallmentsPanel: rename a purchase', () => {
  beforeEach(() => {
    rename.mockReset().mockResolvedValue('Heladera Samsung')
  })

  it('opens the name with the current value and saves the new one', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Cambiar nombre de Heladera' }))
    const field = screen.getByLabelText('Nombre')
    expect(field).toHaveValue('Heladera')
    await user.clear(field)
    await user.type(field, '  Heladera Samsung ')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(rename).toHaveBeenCalledWith({ planId: 'plan1', name: 'Heladera Samsung' })
    expect(screen.queryByLabelText('Nombre')).toBeNull()
  })

  it('does not save an empty name', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Cambiar nombre de Heladera' }))
    await user.clear(screen.getByLabelText('Nombre'))
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
    expect(rename).not.toHaveBeenCalled()
  })

  it('shows what went wrong and keeps the sheet open', async () => {
    rename.mockRejectedValue({ message: 'plan_voided', code: '23514' })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Cambiar nombre de Heladera' }))
    await user.type(screen.getByLabelText('Nombre'), ' 2')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByLabelText('Nombre')).toBeInTheDocument()
  })
})

describe('InstallmentsPanel: installments waiting for confirmation', () => {
  beforeEach(() => {
    confirmOne.mockClear()
    confirmAll.mockClear()
    toast.show.mockClear()
    plan.dueCount = 2
    plan.scheduledCount = 1
    plan.nextDue = { transactionId: 'tx3', number: 3, amountCents: 100_000, closingOn: '2026-12-05' }
  })

  it('says how many are due and how many are only scheduled, per purchase', () => {
    setup()
    expect(screen.getByText('2 por confirmar')).toBeInTheDocument()
    expect(screen.getByText(/1 programada/)).toBeInTheDocument()
    expect(screen.getByText('Tenés 2 cuotas para confirmar')).toBeInTheDocument()
  })

  it('offers no confirm action when nothing is due', () => {
    plan.dueCount = 0
    plan.nextDue = null
    setup()
    expect(screen.queryByRole('button', { name: /Confirmar/ })).toBeNull()
    expect(screen.queryByText(/por confirmar/)).toBeNull()
  })

  it('confirms the next due installment with its registered amount prefilled', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota 3 de Heladera' }))
    expect(screen.getByLabelText('Monto de la cuota')).toHaveValue('1.000')
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(confirmOne).toHaveBeenCalledWith({ transactionId: 'tx3', amountCents: null })
    expect(toast.show).toHaveBeenCalledWith('Cuota confirmada')
  })

  it('confirms every due installment after asking', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Confirmar todas (2)' }))
    expect(confirmAll).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Confirmar' }))
    expect(confirmAll).toHaveBeenCalledWith(null)
    expect(toast.show).toHaveBeenCalledWith('2 cuotas confirmadas')
  })
})

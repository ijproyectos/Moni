import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmInstallment } from './ConfirmInstallment'

const confirm = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('@/shared/ui/toastContext', () => ({ useToast: () => toast }))
vi.mock('../api/useCards', () => ({
  useConfirmInstallment: () => ({ mutateAsync: confirm, isPending: false }),
}))

const target = {
  transactionId: 'tx1',
  description: 'Heladera',
  number: 3,
  count: 12,
  amountCents: 70_000_00,
}

function setup() {
  const onClose = vi.fn()
  render(<ConfirmInstallment target={target} onClose={onClose} />)
  return { onClose, user: userEvent.setup() }
}

describe('ConfirmInstallment', () => {
  beforeEach(() => {
    confirm.mockReset().mockResolvedValue({ id: 'tx1', amountCents: 70_000_00, plannedAmountCents: null })
    toast.show.mockReset()
  })

  it('prefills the registered amount and explains why it can change', () => {
    setup()
    expect(screen.getByLabelText('Monto de la cuota')).toHaveValue('70.000')
    expect(screen.getByText(/El banco puede cobrarte un monto distinto/)).toBeInTheDocument()
    expect(screen.getByText('Heladera · cuota 3 de 12')).toBeInTheDocument()
    expect(screen.queryByText(/Monto registrado/)).toBeNull()
  })

  it('confirms the registered amount without sending a correction', async () => {
    const { user, onClose } = setup()
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(confirm).toHaveBeenCalledWith({ transactionId: 'tx1', amountCents: null })
    expect(toast.show).toHaveBeenCalledWith('Cuota confirmada')
    expect(onClose).toHaveBeenCalled()
  })

  it('tells the person when the installment was already confirmed with another amount (idempotent RPC)', async () => {
    confirm.mockResolvedValue({ id: 'tx1', amountCents: 70_000_00, plannedAmountCents: null })
    const { user, onClose } = setup()
    const field = screen.getByLabelText('Monto de la cuota')
    await user.clear(field)
    await user.type(field, '71500')
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(toast.show).toHaveBeenCalledTimes(1)
    expect(toast.show).toHaveBeenCalledWith('Esa cuota ya estaba confirmada por $70.000')
    expect(onClose).toHaveBeenCalled()
  })

  it('says "Cuota confirmada" when the stored amount is the one submitted', async () => {
    confirm.mockResolvedValue({ id: 'tx1', amountCents: 71_500_00, plannedAmountCents: 70_000_00 })
    const { user } = setup()
    const field = screen.getByLabelText('Monto de la cuota')
    await user.clear(field)
    await user.type(field, '71500')
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(toast.show).toHaveBeenCalledWith('Cuota confirmada')
  })

  it('sends the corrected amount and shows the registered one for reference', async () => {
    const { user } = setup()
    const field = screen.getByLabelText('Monto de la cuota')
    await user.clear(field)
    await user.type(field, '71500')
    expect(screen.getByText('Monto registrado: $70.000')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(confirm).toHaveBeenCalledWith({ transactionId: 'tx1', amountCents: 71_500_00 })
  })

  it('does not confirm an empty or zero amount, and the field never holds more than two decimals', async () => {
    const { user } = setup()
    const field = screen.getByLabelText('Monto de la cuota')
    const button = screen.getByRole('button', { name: 'Confirmar cuota' })
    await user.clear(field)
    expect(button).toBeDisabled()
    await user.type(field, '0')
    expect(button).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('mayor a cero')
    expect(confirm).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, '10,555')
    expect(field).toHaveValue('10,55')
    expect(button).toBeEnabled()
  })

  it('shows the database error and keeps the sheet open', async () => {
    confirm.mockRejectedValue({ message: 'installment_not_due', code: '23514' })
    const { user, onClose } = setup()
    await user.click(screen.getByRole('button', { name: 'Confirmar cuota' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('todavía no se puede confirmar')
    expect(toast.show).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})

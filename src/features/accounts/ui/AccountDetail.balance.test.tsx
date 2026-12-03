import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeAccount } from '../domain/testing'
import type { Account } from '../domain/account'
import { AccountDetail } from './AccountDetail'

vi.mock('../api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: null, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('../api/useAccounts', () => ({
  useUpdateAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAdjustAccountBalance: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTransferData: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useClassifyOpeningBalance: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function setup(account: Account) {
  render(
    <MemoryRouter>
      <ToastProvider>
        <AccountDetail
          account={account}
          tone="bg-forest text-cream"
          origin={{ top: 0, height: 96 }}
          incomeCategories={[]}
          canDelete
          canPayCard
          onClose={vi.fn()}
          onDelete={vi.fn()}
          onPayCard={vi.fn()}
        />
      </ToastProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('AccountDetail: derived balance guidance', () => {
  it('shows the caption and no warning for a positive balance', () => {
    setup(makeAccount({ kind: 'cash', balanceCents: 100_00 }))
    expect(screen.getAllByText('Según tus movimientos').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Ajustar al saldo real' })).toBeNull()
    expect(screen.queryByText(/Registraste más gastos/)).toBeNull()
  })

  it('negative cash shows the notice and the action opens the existing adjust flow', async () => {
    const user = setup(makeAccount({ kind: 'cash', balanceCents: -2_327_688_78 }))
    expect(screen.getByText(/Si el saldo real es otro, ajustalo\./)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Ajustar al saldo real' }))
    expect(screen.getByLabelText('Saldo real')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Ajustar al saldo real' })).toBeNull()
  })

  it('negative bank uses the overdraft wording', () => {
    setup(makeAccount({ kind: 'bank', name: 'Santander', balanceCents: -50_00 }))
    expect(screen.getByText(/Si no es un descubierto, ajustalo\./)).toBeVisible()
  })

  it('credit cards get neither caption nor notice', () => {
    setup(makeAccount({ kind: 'credit_card', name: 'Visa', balanceCents: -50_00 }))
    expect(screen.queryByText('Según tus movimientos')).toBeNull()
    expect(screen.queryByText(/Registraste más gastos/)).toBeNull()
  })

  it('wallets show no balance, caption, warning or adjust action', () => {
    setup(makeAccount({ kind: 'wallet', name: 'Mercado Pago', balanceCents: -123_456_00 }))
    expect(screen.queryByText('Saldo')).toBeNull()
    expect(screen.queryByText('Saldo actual')).toBeNull()
    expect(screen.queryByText('Según tus movimientos')).toBeNull()
    expect(screen.queryByText(/Registraste más gastos/)).toBeNull()
    expect(screen.queryByText(/No es el saldo de tu cuenta de Mercado Pago/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Ajustar/ })).toBeNull()
    expect(document.body).not.toHaveTextContent(/123\.456/)
  })
})

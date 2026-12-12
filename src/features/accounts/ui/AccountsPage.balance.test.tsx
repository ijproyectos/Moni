import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeAccount } from '../domain/testing'
import { AccountsPage } from './AccountsPage'

vi.mock('@/features/accounts/api/useCardCommitments', () => ({
  useCardCommitments: () => ({ byAccount: new Map(), isLoading: false }),
}))
vi.mock('../api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: null, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const accounts = vi.hoisted(() => ({ current: [] as unknown[] }))
vi.mock('../api/useAccounts', () => ({
  useAccounts: () => ({ isLoading: false, isError: false, data: accounts.current }),
  useCreateAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/goals/api/useSavings', () => ({ useSavings: () => ({ data: undefined }) }))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/transactions/ui/movementSheetContext', () => ({
  useMovementSheet: () => ({ openNew: vi.fn(), openEdit: vi.fn() }),
}))
vi.mock('@/features/mpImport/ui/MpImportSection', () => ({ MpImportSection: () => null }))

function renderWith(list: unknown[]) {
  accounts.current = list
  render(
    <MemoryRouter>
      <ToastProvider>
        <AccountsPage />
      </ToastProvider>
    </MemoryRouter>,
  )
}

describe('Medios de pago: derived balances on the tiles', () => {
  it('shows the balance but no "Según tus movimientos" legend on any tile', () => {
    renderWith([
      makeAccount({ id: '1', name: 'Efectivo', kind: 'cash', balanceCents: 10_00 }),
      makeAccount({ id: '2', name: 'Santander', kind: 'bank', balanceCents: 10_00 }),
      makeAccount({ id: '3', name: 'Ualá', kind: 'wallet', balanceCents: 10_00 }),
      makeAccount({ id: '4', name: 'Visa', kind: 'credit_card', balanceCents: -10_00 }),
    ])
    expect(screen.queryByText('Según tus movimientos')).toBeNull()
    expect(screen.queryByText('Revisá este saldo')).toBeNull()
    expect(screen.getByText('Deuda')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir Efectivo' })).toHaveTextContent('$10')
  })

  it('flags negative cash and bank with a text chip', () => {
    renderWith([
      makeAccount({ id: '1', name: 'Efectivo', kind: 'cash', balanceCents: -10_00 }),
      makeAccount({ id: '2', name: 'Santander', kind: 'bank', balanceCents: -10_00 }),
    ])
    expect(screen.getAllByText('Revisá este saldo')).toHaveLength(2)
  })

  it('shows no balance, caption, note or warning on wallet tiles', () => {
    renderWith([
      makeAccount({ id: '1', name: 'Mercado Pago', kind: 'wallet', balanceCents: 123_456_00 }),
      makeAccount({ id: '2', name: 'Ualá', kind: 'wallet', balanceCents: -9_876_00 }),
    ])
    expect(screen.getByRole('button', { name: 'Abrir Mercado Pago' })).toBeVisible()
    expect(screen.queryByText('Según tus movimientos')).toBeNull()
    expect(screen.queryByText('Revisá este saldo')).toBeNull()
    expect(screen.queryByText(/No es el saldo de tu cuenta/)).toBeNull()
    expect(document.body).not.toHaveTextContent(/123\.456|9\.876/)
  })
})

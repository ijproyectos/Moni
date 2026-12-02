import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeAccount } from '../domain/testing'
import { AccountsPage } from './AccountsPage'

const state = vi.hoisted(() => ({ defaultAccountId: 'visa' as string | null }))
vi.mock('@/features/accounts/api/useCardCommitments', () => ({
  useCardCommitments: () => ({ byAccount: new Map(), isLoading: false }),
}))
vi.mock('../api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: state.defaultAccountId, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../api/useAccounts', () => ({
  useAccounts: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeAccount({ id: 'cash', name: 'Efectivo', kind: 'cash' }),
      makeAccount({ id: 'visa', name: 'Visa', kind: 'credit_card', balanceCents: -50_000 }),
    ],
  }),
  useCreateAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/goals/api/useSavings', () => ({ useSavings: () => ({ data: undefined }) }))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/mpImport/ui/MpImportSection', () => ({ MpImportSection: () => null }))
vi.mock('@/features/transactions/ui/movementSheetContext', () => ({
  useMovementSheet: () => ({ openNew: vi.fn(), openEdit: vi.fn() }),
}))

function setup() {
  render(
    <MemoryRouter>
      <ToastProvider>
        <AccountsPage />
      </ToastProvider>
    </MemoryRouter>,
  )
}

describe('Medios de pago: default badge', () => {
  it('shows the text badge only on the default account', () => {
    setup()
    expect(screen.getAllByText('Predeterminada')).toHaveLength(1)
    const visa = screen.getByRole('button', { name: 'Abrir Visa' })
    expect(within(visa).getByText('Predeterminada')).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: 'Abrir Efectivo' })).queryByText('Predeterminada')).toBeNull()
  })

  it('shows no badge without a default', () => {
    state.defaultAccountId = null
    setup()
    expect(screen.queryByText('Predeterminada')).toBeNull()
  })
})

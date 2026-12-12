import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeAccount } from '../domain/testing'
import { AccountsPage } from './AccountsPage'

vi.mock('@/features/accounts/api/useCardCommitments', () => ({
  useCardCommitments: () => ({
    isLoading: false,
    byAccount: new Map([
      ['visa', { accountId: 'visa', scheduledCents: 30_000_00, scheduledCount: 3, dueCents: 0, dueCount: 0 }],
    ]),
  }),
}))
vi.mock('../api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: null, isLoading: false }),
  useSetDefaultAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../api/useAccounts', () => ({
  useAccounts: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeAccount({ id: 'cash', name: 'Efectivo', kind: 'cash', balanceCents: 5_000_00 }),
      makeAccount({
        id: 'visa',
        name: 'Visa',
        kind: 'credit_card',
        balanceCents: -60_000_00,
        creditLimitCents: 500_000_00,
        closingDay: 25,
        dueDay: 5,
      }),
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

describe('Medios de pago: balance on the list tiles', () => {
  it('keeps the main balance but not the available credit line', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AccountsPage />
        </ToastProvider>
      </MemoryRouter>,
    )
    const visa = within(screen.getByRole('button', { name: 'Abrir Visa' }))
    expect(visa.getByText('Deuda')).toBeInTheDocument()
    expect(visa.getByText('$60.000')).toBeInTheDocument()
    expect(visa.queryByText(/Disponible/)).toBeNull()
    expect(within(screen.getByRole('button', { name: 'Abrir Efectivo' })).getByText('$5.000')).toBeInTheDocument()
  })
})

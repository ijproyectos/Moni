import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { todayIso } from '@/shared/lib/month'
import { makeTransaction } from '../domain/testing'
import { ActivityPage } from './ActivityPage'

const today = todayIso()
const mpIds = vi.hoisted(() => ({ ids: new Set<string>() }))

vi.mock('@/features/dashboard/api/useMonthSummary', () => ({ useMonthSummary: () => ({ data: undefined }) }))
vi.mock('../api/useTransactions', () => ({
  useTransactions: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeTransaction({ id: 'mp', note: 'Kiosco', occurredOn: today }),
      makeTransaction({ id: 'plain', note: 'Cine', occurredOn: today }),
      makeTransaction({ id: 'adj', kind: 'adjustment_in', categoryId: null, note: 'Ajuste de saldo', occurredOn: today }),
      makeTransaction({ id: 'sav', kind: 'savings_out', categoryId: null, note: 'Meta', occurredOn: today }),
    ],
  }),
  useTransfers: () => ({ isLoading: false, isError: false, data: [] }),
  useVoidTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVoidTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/cards/api/useCards', () => ({
  useConfirmInstallment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVoidInstallmentPlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/groups/api/useGroups', () => ({ useMyGroups: () => ({ data: [] }) }))
vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: [] }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [] }) }))
vi.mock('@/features/mpImport/api/useMpImport', () => ({ useMpImportedIds: () => mpIds.ids }))

describe('Activity: Mercado Pago avatar', () => {
  it('shows the logo only on imported expenses, never on adjustments or savings moves', () => {
    mpIds.ids = new Set(['mp', 'adj', 'sav'])
    render(
      <MemoryRouter>
        <ActivityPage />
      </MemoryRouter>,
    )
    const logos = screen.getAllByRole('img', { name: 'Mercado Pago' })
    expect(logos).toHaveLength(1)
    const row = screen.getByRole('button', { name: 'Editar Kiosco' }).closest('li') ?? document.body
    expect(within(row as HTMLElement).getByRole('img', { name: 'Mercado Pago' })).toBeInTheDocument()
  })
})

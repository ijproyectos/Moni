import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { makeTransaction } from '../domain/testing'
import { ActivityPage } from './ActivityPage'

const rows = [
  makeTransaction({
    id: 'due',
    note: 'Heladera',
    amountCents: 70_000_00,
    occurredOn: '2026-11-15',
    statementClosingOn: '2026-11-15',
    installmentPlanId: 'plan-1',
    installmentNumber: 3,
    installmentsTotal: 6,
    status: 'scheduled',
  }),
]
vi.mock('@/features/dashboard/api/useMonthSummary', () => ({
  useMonthSummary: () => ({ data: undefined }),
}))
vi.mock('../api/useTransactions', () => ({
  useTransactions: () => ({ isLoading: false, isError: false, data: rows }),
  useTransfers: () => ({ isLoading: false, isError: false, data: [] }),
  useVoidTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVoidTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/cards/api/useCards', () => ({
  useVoidInstallmentPlan: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useConfirmInstallment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/groups/api/useGroups', () => ({ useMyGroups: () => ({ data: [] }) }))
vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: [] }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [] }) }))

const mpIds = vi.hoisted(() => ({ ids: new Set<string>() }))
vi.mock('@/features/mpImport/api/useMpImport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/mpImport/api/useMpImport')>()),
  useMpImportedIds: () => mpIds.ids,
}))

describe('Activity: "Confirmar" follows the Argentina date', () => {
  const originalTz = process.env.TZ
  beforeEach(() => {
    process.env.TZ = 'Pacific/Auckland' // UTC+13: the device is a day ahead around Argentina midnight
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  const renderPage = () =>
    render(
      <MemoryRouter>
        <ActivityPage />
      </MemoryRouter>,
    )

  it('offers no confirmation while Argentina is still the day before the closing', () => {
    vi.setSystemTime(new Date('2026-11-15T01:30:00Z')) // Argentina 14 Nov
    renderPage()
    expect(screen.getByText(/^Cuota 3\/6 · programada/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Confirmar /})).toBeNull()
  })

  it('offers it as soon as Argentina reaches the closing day', () => {
    vi.setSystemTime(new Date('2026-11-15T03:30:00Z')) // Argentina 15 Nov 00:30
    renderPage()
    expect(screen.getByText(/^Cuota 3\/6 · por confirmar/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirmar Heladera cuota 3/6' })).toBeInTheDocument()
  })
})

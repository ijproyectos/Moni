import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { MonthSummary } from '../domain/monthSummary'
import { HomePage } from './HomePage'

const AVAILABLE = 500_000_00

// What the server answers for the current month: its own income and expenses, and the available money (today's
// balance of the accounts).
const summary = (over: Partial<MonthSummary> = {}): MonthSummary => ({
  incomeCents: 0,
  expenseCents: 0,
  balanceCents: 0,
  availableBalanceCents: AVAILABLE,
  byCategory: [],
  daily: [],
  recent: [],
  ...over,
})
const SUMMARIES: Record<string, MonthSummary> = {
  '2026-11-01': summary({ incomeCents: 1_000_000_00, expenseCents: 300_000_00 }),
}
const asked = vi.hoisted(() => ({ months: [] as string[] }))

vi.mock('@/features/assistant/ui/MoniAgent', () => ({
  MoniAgent: () => <div data-testid="moni-agent" />,
}))
vi.mock('@/features/notifications/ui/NotificationCenter', () => ({
  PlusBell: () => <button type="button" aria-label="Notificaciones" />,
}))
vi.mock('../api/useMonthSummary', () => ({
  useMonthSummary: (month: string) => {
    asked.months.push(month)
    return {
      isLoading: false,
      isError: false,
      data: SUMMARIES[month] ?? summary(),
      refetch: vi.fn(),
    }
  },
}))
vi.mock('@/features/auth/api/authContext', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'a@b.c' } }),
}))
vi.mock('@/features/auth/api/useProfile', () => ({
  useProfile: () => ({ data: { display_name: 'Iara', avatar_url: null } }),
}))
vi.mock('@/features/onboarding/api/useGoals', () => ({
  useEnabledFeatures: () => new Set<string>(),
}))
vi.mock('@/features/goals/api/useSavings', () => ({
  useSavings: () => ({ data: { goals: [] } }),
  useSavingsNoticeCount: () => 0,
  useSavingsPlanData: () => ({ data: undefined }),
}))
vi.mock('@/features/recurring/api/useRecurringReminders', () => ({
  useRecurringReminders: () => [],
}))
vi.mock('../api/useHomeStories', () => ({ useHomeStories: () => [] }))
vi.mock('@/features/cards/api/useCards', () => ({
  useVoidInstallmentPlan: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/features/debts/api/useDebts', () => ({
  useUnreadNoticeCount: () => 0,
  usePendingDebts: () => ({ debts: [] }),
}))
vi.mock('../api/useDailyAllowance', () => ({
  useDailyAllowance: () => ({
    isLoading: false,
    allowance: { kind: 'sin-datos' },
    status: null,
    pace: null,
  }),
}))
vi.mock('@/features/plus/api/usePlus', () => ({ usePlus: () => ({ isPlus: false }) }))
vi.mock('@/features/groups/api/useGroups', () => ({ useMyGroups: () => ({ data: [] }) }))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: [] }) }))
vi.mock('@/features/categories/api/useCategories', () => ({ useCategories: () => ({ data: [] }) }))
vi.mock('@/features/transactions/api/useTransactions', () => ({
  useTransactions: () => ({ data: [] }),
  useTransfers: () => ({ data: [] }),
  useVoidTransaction: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/features/transactions/ui/movementSheetContext', () => ({
  useMovementSheet: () => ({ openNew: vi.fn(), openEdit: vi.fn() }),
}))
vi.mock('@/features/budgets/api/useBudgets', () => ({ useBudgetStatus: () => ({ data: [] }) }))
vi.mock('@/features/insights/api/useAnts', () => ({
  useAnts: () => ({ data: { monthTotalCents: 0 } }),
}))

function setup() {
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

vi.mock('@/features/transactions/ui/QuickAdd', () => ({
  QuickAdd: () => <section aria-label="Cargar un movimiento" />,
}))
vi.mock('./TodayHighlights', () => ({ TodayHighlights: () => null }))
vi.mock('@/features/walletImport/ui/WalletFxPrompt', () => ({ WalletFxPrompts: () => null }))
vi.mock('@/features/walletImport/ui/WalletPendingPrompt', () => ({ WalletPendingPrompts: () => null }))

describe('Hoy: estructura del diseño', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T15:00:00-03:00'))
    asked.months = []
  })
  afterEach(() => vi.useRealTimers())

  it('does not show the month totals, "En qué se fue" nor Hormigas: they live elsewhere', () => {
    setup()
    expect(screen.queryByRole('group', { name: 'Gastos e ingresos del mes' })).toBeNull()
    expect(screen.queryByText('Dinero disponible')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'En qué se fue' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Hormigas/ })).toBeNull()
  })

  it('always uses the current month: there is no month picker, label or arrows', () => {
    setup()
    expect(asked.months).toContain('2026-11-01')
    // October is asked only to compare spending at the same day, never to show it.
    expect(screen.queryByRole('listbox', { name: 'Mes' })).toBeNull()
    expect(screen.queryByRole('button', { name: /noviembre/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Mes (anterior|siguiente)/ })).toBeNull()
  })

  it('draws the hero, the loading buttons, and no question field nor shared card', () => {
    setup()
    expect(screen.getByRole('region', { name: 'Disponible en cuentas' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Cargar un movimiento' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Preguntale a Moni' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Gastos compartidos' })).toBeNull()
  })
})

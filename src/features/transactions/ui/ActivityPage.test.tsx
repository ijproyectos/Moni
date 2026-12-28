import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { monthStart, shiftMonth, todayIso } from '@/shared/lib/month'
import { makeTransaction } from '../domain/testing'
import { ActivityPage } from './ActivityPage'

const FOOD = '22222222-2222-4222-8222-222222222222'
const SALARY = '33333333-3333-4333-8333-333333333333'
const HEALTH = '44444444-4444-4444-8444-444444444444'
const groupRows = vi.hoisted(() => ({ rows: [] as unknown[] }))
const voidTx = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const voidPlan = vi.hoisted(() => vi.fn().mockResolvedValue(1))
const today = todayIso()
// Two months back: outside whatever month the page opens on.
const oldDay = `${shiftMonth(monthStart(today), -2).slice(0, 8)}15`

vi.mock('../api/useTransactions', () => ({
  useTransactions: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeTransaction({
        id: 'e1',
        note: 'Cena',
        categoryId: FOOD,
        amountCents: 2_200_000,
        occurredOn: today,
        tripId: 'trip1',
        funding: 'savings',
      }),
      makeTransaction({
        id: 'i1',
        kind: 'income',
        note: 'Sueldo octubre',
        categoryId: SALARY,
        amountCents: 9_700_000,
        occurredOn: today,
      }),
      makeTransaction({
        id: 'o1',
        note: 'Alquiler viejo',
        categoryId: null,
        amountCents: 5_000_000,
        occurredOn: oldDay,
      }),
      ...(groupRows.rows as never[]),
    ],
  }),
  useTransfers: () => ({ isLoading: false, isError: false, data: [] }),
  useLinkTransactionToTrip: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVoidTransaction: () => ({ mutateAsync: voidTx, isPending: false }),
  useVoidTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/cards/api/useCards', () => ({
  useVoidInstallmentPlan: () => ({ mutateAsync: voidPlan, isPending: false }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({
  useCategories: () => ({
    data: [
      {
        id: FOOD,
        kind: 'expense',
        name: 'Comida',
        icon: 'Utensils',
        color: '#E5533D',
        archivedAt: null,
      },
      {
        id: SALARY,
        kind: 'income',
        name: 'Sueldo',
        icon: 'Wallet',
        color: '#0E8A6D',
        archivedAt: null,
      },
      {
        id: HEALTH,
        kind: 'expense',
        name: 'Salud',
        icon: 'Heart',
        color: '#C23B6B',
        archivedAt: null,
      },
    ],
  }),
}))
vi.mock('@/features/dashboard/api/useMonthSummary', () => ({
  // Server daily totals: today has the 22.000 dinner plus 3.000 of the person's share of a group expense.
  useMonthSummary: (month: string) => ({
    data: { daily: month.slice(0, 7) === today.slice(0, 7) ? [{ day: today, expenseCents: 2_500_000, incomeCents: 0 }] : [] },
  }),
}))
vi.mock('@/features/groups/api/useGroups', () => ({ useMyGroups: () => ({ data: [{ id: 'grp1', name: 'Santander' }, { id: 'grp2', name: 'Sin gastos' }] }) }))
vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: [{ id: 'trip1', name: 'Brasil' }] }) }))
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

describe('ActivityPage', () => {
  beforeEach(() => {
    voidTx.mockClear()
    groupRows.rows = []
    window.localStorage.clear()
  })

  it('lists the month and filters by search text', async () => {
    const user = setup()
    expect(screen.getByText('3 movimientos')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Buscar' }))
    await user.type(screen.getByLabelText('Buscar por nombre o categoría'), 'cena')
    expect(screen.getByText('1 movimiento')).toBeInTheDocument()
    expect(screen.queryByText('Sueldo octubre')).not.toBeInTheDocument()
  })

  it('says which trip a trip expense belongs to and when it was paid with savings', () => {
    setup()
    const row = screen.getByRole('button', { name: 'Ver detalle de Cena' })
    expect(row).toHaveTextContent('Viaje · Brasil')
    expect(row).toHaveTextContent('Ahorros')
  })

  it('filters by trip with its own chip group and clears the category choice (and vice versa)', async () => {
    const user = setup()
    const trips = screen.getByRole('group', { name: 'Filtrar por viaje' })
    expect(within(trips).getAllByRole('button')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    expect(screen.getByRole('button', { name: 'Comida' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(trips).getByRole('button', { name: 'Brasil' }))
    expect(within(trips).getByRole('button', { name: 'Brasil' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Comida' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('1 movimiento')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    expect(within(trips).getByRole('button', { name: 'Brasil' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('filters by group (every group I belong to, even without my expenses), is exclusive with category and trip, and Todas clears it', async () => {
    groupRows.rows = [
      makeTransaction({ id: 'g1', note: 'Nafta', categoryId: HEALTH, amountCents: 1_000_000, occurredOn: today, groupId: 'grp1', sharedExpenseId: 'se1' }),
    ]
    const user = setup()
    expect(screen.getByText('4 movimientos')).toBeInTheDocument()
    const groups = screen.getByRole('group', { name: 'Filtrar por grupo' })
    expect(within(groups).getAllByRole('button')).toHaveLength(2)
    expect(within(groups).getByRole('button', { name: 'Sin gastos' })).toBeInTheDocument()
    await user.click(within(groups).getByRole('button', { name: 'Santander' }))
    expect(within(groups).getByRole('button', { name: 'Santander' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1 movimiento')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ver detalle de Nafta' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    expect(within(groups).getByRole('button', { name: 'Santander' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(within(groups).getByRole('button', { name: 'Santander' }))
    await user.click(within(screen.getByRole('group', { name: 'Filtrar por viaje' })).getByRole('button', { name: 'Brasil' }))
    expect(within(groups).getByRole('button', { name: 'Santander' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(within(groups).getByRole('button', { name: 'Santander' }))
    await user.click(screen.getByRole('button', { name: 'Todas' }))
    expect(within(groups).getByRole('button', { name: 'Santander' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('4 movimientos')).toBeInTheDocument()
  })

  it('a push about a registered payment opens that movement\'s detail (?mov=<id>)', () => {
    render(
      <MemoryRouter initialEntries={['/actividad?mov=e1']}>
        <ActivityPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('dialog')).toHaveTextContent('Cena')
  })

  it('shows every movement by default, not only the current month', () => {
    setup()
    expect(screen.getByText('3 movimientos')).toBeInTheDocument()
    expect(screen.getByText('Alquiler viejo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Todo' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Por mes' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('narrows to the month only when "Por mes" is chosen, and goes back with "Todo"', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Por mes' }))
    expect(screen.getByText('2 movimientos')).toBeInTheDocument()
    expect(screen.queryByText('Alquiler viejo')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mes anterior' }))
    await user.click(screen.getByRole('button', { name: 'Mes anterior' }))
    expect(screen.getByText('Alquiler viejo')).toBeInTheDocument()
    expect(screen.getByText('1 movimiento')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Por mes' }))
    expect(screen.getByText('3 movimientos')).toBeInTheDocument()
  })

  it('by default it covers the whole history and has no month navigation', () => {
    setup()
    expect(screen.getByText('Todo el historial')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mes anterior' })).not.toBeInTheDocument()
  })

  it('filters by kind by tapping Gastos or Ingresos, and tapping again clears it', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ingresos' }))
    expect(screen.getByRole('button', { name: 'Ingresos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('1 ingreso')).toBeInTheDocument()
    expect(screen.getByText('Sueldo octubre')).toBeInTheDocument()
    expect(screen.queryByText('Cena')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Todo' }))
    expect(screen.getByText('3 movimientos')).toBeInTheDocument()
  })

  it('compares the spending of the month with the previous one', async () => {
    const user = setup()
    const card = screen.getByRole('region', { name: /^Gastos: .* contra/ })
    // 22.000 of the dinner plus 3.000 of my share of a group expense, as Home counts it.
    expect(card).toHaveTextContent('$25.000')
    expect(card).toHaveTextContent('Incluye $3.000 de tu parte en gastos grupales, que no figuran en la lista')
    // Nothing spent the month before: no percentage is invented.
    expect(card).not.toHaveTextContent('%')
    expect(card).toHaveTextContent('Comparado al mismo día del mes')
    await user.click(screen.getByRole('button', { name: 'Ingresos' }))
    expect(screen.getByRole('region', { name: /^Ingresos: .* contra/ })).toHaveTextContent('$97.000')
  })

  it('the category filter also narrows the month comparison and says which category it is', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    const card = screen.getByRole('region', { name: /^Gastos · Comida: .* contra/ })
    expect(card).toHaveTextContent(/^Gastos · Comida · \w+ vs \w+/)
    expect(card).toHaveTextContent('$22.000')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    expect(screen.getByRole('region', { name: /^Gastos: .* contra/ })).toBeInTheDocument()
  })

  it('says so, with no percentage, when the selected category has no spending in either month', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Salud' }))
    const card = screen.getByRole('region', { name: /^Gastos · Salud: .* contra/ })
    expect(card).toHaveTextContent('Sin gastos en esta categoría')
    expect(card).not.toHaveTextContent('%')
    expect(card).not.toHaveTextContent('$0')
  })

  it('opens the detail of a movement with its real data and edits or deletes from there', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Ver detalle de Cena' }))
    const dialog = screen.getByRole('dialog', { name: 'Detalle del movimiento' })
    expect(within(dialog).getByText('Cena')).toBeInTheDocument()
    expect(within(dialog).getByText('Fecha')).toBeInTheDocument()
    expect(within(dialog).getByText('Categoría')).toBeInTheDocument()
    expect(within(dialog).queryByText('Por voz')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar' }))
    await user.click(within(screen.getByRole('dialog', { name: '¿Eliminar este movimiento?' })).getByRole('button', { name: 'Eliminar' }))
    expect(voidTx).toHaveBeenCalledWith('e1')
  })

  it('every movement has a real button for what the swipe does (right voids, left edits)', async () => {
    const user = setup()
    expect(screen.getByRole('button', { name: 'Cambiar nombre de Cena' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Eliminar Cena' }))
    expect(screen.getByRole('dialog', { name: '¿Eliminar este movimiento?' })).toBeInTheDocument()
  })

  it('asks for confirmation before voiding a movement', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Eliminar Cena' }))
    const dialog = screen.getByRole('dialog', { name: '¿Eliminar este movimiento?' })
    expect(voidTx).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar' }))
    expect(voidTx).toHaveBeenCalledWith('e1')
  })

  it('cancelling the confirmation keeps the movement', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Eliminar Cena' }))
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(voidTx).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('calendar and grouping', () => {
    const groupByCategory = () => screen.getByRole('button', { name: 'Agrupar por categoría' })
    const groupByDay = () => screen.getByRole('button', { name: 'Ver por día' })
    const openCalendar = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole('button', { name: 'Ver calendario' }))
    const openMonth = async (user: ReturnType<typeof userEvent.setup>) => {
      await openCalendar(user)
      if (screen.queryByRole('button', { name: 'Ver el mes completo' }))
        await user.click(screen.getByRole('button', { name: 'Ver el mes completo' }))
    }

    it('starts by days without calendar; the icon opens it unfolded and it folds to the week strip', async () => {
      const user = setup()
      expect(screen.queryByRole('group', { name: 'Últimos días del mes' })).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Calendario del mes' })).not.toBeInTheDocument()
      await openCalendar(user)
      expect(screen.getByRole('region', { name: 'Calendario del mes' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Ocultar el calendario' }))
      expect(screen.queryByRole('region', { name: 'Calendario del mes' })).not.toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'Últimos días del mes' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Ver el mes completo' }))
      expect(screen.getByRole('region', { name: 'Calendario del mes' })).toBeInTheDocument()
    })

    it('one icon switches between the calendar and the plain list of days', async () => {
      const user = setup()
      await openCalendar(user)
      expect(screen.getByRole('region', { name: 'Calendario del mes' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Ver como lista' }))
      expect(screen.queryByRole('region', { name: 'Calendario del mes' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ver calendario' })).toBeInTheDocument()
    })

    it('the open calendar keeps its own month navigation', async () => {
      const user = setup()
      await openMonth(user)
      expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Mes siguiente' })).toBeDisabled()
    })

    it('grouping by category lists the month by category, biggest total first, with no days', async () => {
      const user = setup()
      await user.click(groupByCategory())
      expect(screen.queryByRole('group', { name: 'Últimos días del mes' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Día \d+$/ })).not.toBeInTheDocument()
      const headings = screen
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent)
        .filter((t) => t === 'Sueldo' || t === 'Comida')
      expect(headings).toEqual(['Sueldo', 'Comida'])
      const comida = screen.getByRole('region', { name: 'Comida' })
      expect(within(comida).getByText('1 movimiento')).toBeInTheDocument()
      expect(within(comida).getByText('Cena')).toBeInTheDocument()
    })

    it('respects the search filter when grouped by category', async () => {
      const user = setup()
      await user.click(groupByCategory())
      await user.click(screen.getByRole('button', { name: 'Buscar' }))
      await user.type(screen.getByLabelText('Buscar por nombre o categoría'), 'cena')
      expect(screen.getByRole('region', { name: 'Comida' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Sueldo' })).not.toBeInTheDocument()
    })

    it('ignores the selected day when grouped by category and restores it back by day', async () => {
      const user = setup()
      const otherDay = Number(today.slice(8, 10)) === 1 ? 2 : 1
      await openMonth(user)
      await user.click(screen.getByRole('button', { name: `Día ${otherDay}` }))
      expect(screen.getByText('No encontramos movimientos')).toBeInTheDocument()
      await user.click(groupByCategory())
      expect(screen.getByRole('region', { name: 'Comida' })).toBeInTheDocument()
      await openCalendar(user)
      expect(screen.getByText('No encontramos movimientos')).toBeInTheDocument()
    })

    it('filters by a day tapped on the week strip and clears it with a second tap', async () => {
      const user = setup()
      const todayNumber = Number(today.slice(8, 10))
      await openCalendar(user)
      await user.click(screen.getByRole('button', { name: 'Ocultar el calendario' }))
      await user.click(screen.getByRole('button', { name: `Día ${todayNumber}` }))
      expect(screen.getByText('Cena')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: `Día ${todayNumber}` })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await user.click(screen.getByRole('button', { name: `Día ${todayNumber}` }))
      expect(screen.getByRole('button', { name: `Día ${todayNumber}` })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    })

    it('remembers the chosen grouping', async () => {
      const user = setup()
      await user.click(groupByCategory())
      expect(window.localStorage.getItem('moni:activity-view:v1')).toBe('list')
    })

    it('opens in the stored grouping', () => {
      window.localStorage.setItem('moni:activity-view:v1', 'list')
      setup()
      expect(groupByDay()).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Comida' })).toBeInTheDocument()
    })

    it('falls back to days when the stored value is unknown', () => {
      window.localStorage.setItem('moni:activity-view:v1', 'grid')
      setup()
      expect(screen.queryByRole('region', { name: 'Calendario del mes' })).not.toBeInTheDocument()
      expect(groupByCategory()).toBeInTheDocument()
    })
  })
})

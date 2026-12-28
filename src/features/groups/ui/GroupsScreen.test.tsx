import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ReceiptText, ShoppingCart } from 'lucide-react'
import { GroupsScreen, type LastExpenseRow, type ListedGroup } from './GroupsScreen'

const group = (over: Partial<ListedGroup> = {}): ListedGroup => ({
  id: 'g1',
  name: 'Casa',
  kind: 'casa',
  role: 'owner',
  memberCount: 3,
  myNetCents: 0,
  lastActivity: '2026-10-01T00:00:00Z',
  peopleCount: 3,
  ...over,
})

function renderScreen(
  onOpenDebts = vi.fn(),
  groups: ListedGroup[] = [
    group({ myNetCents: 30_000_00 }),
    group({ id: 'g2', name: 'Brasil', kind: 'viaje', myNetCents: -12_500_00 }),
  ],
  lastExpense?: LastExpenseRow,
) {
  render(
    <MemoryRouter>
      <GroupsScreen
        groups={groups}
        lastExpense={lastExpense}
        isLoading={false}
        isError={false}
        onRetry={vi.fn()}
        onNewGroup={vi.fn()}
        onOpenDebts={onOpenDebts}
      />
    </MemoryRouter>,
  )
  return { onOpenDebts, user: userEvent.setup() }
}

describe('Grupos: the green hero "Te deben" / "Debés"', () => {
  it('shows what the person is owed in the hero and what they owe below', () => {
    renderScreen()
    const owed = screen.getByRole('button', { name: 'Ver lo que te deben' })
    expect(owed).toHaveTextContent('Te deben')
    expect(owed).toHaveTextContent('+$30.000')
    const owe = screen.getByRole('button', { name: 'Ver lo que debés' })
    expect(owe).toHaveTextContent('Debés')
    expect(owe).toHaveTextContent('$12.500')
  })

  it('shows the cents with a comma, smaller', () => {
    renderScreen(vi.fn(), [group({ myNetCents: 57_729_065 })])
    expect(screen.getByRole('button', { name: 'Ver lo que te deben' })).toHaveTextContent(
      '+$577.290,65',
    )
  })

  it('says "$0 · sin deudas" when nothing is owed', () => {
    renderScreen(vi.fn(), [group({ myNetCents: 100 })])
    expect(screen.getByRole('button', { name: 'Ver lo que debés' })).toHaveTextContent(
      '$0 · sin deudas',
    )
  })

  it('tapping "Debés" opens the debts on the "Debo" tab', async () => {
    const { user, onOpenDebts } = renderScreen()
    await user.click(screen.getByRole('button', { name: 'Ver lo que debés' }))
    expect(onOpenDebts).toHaveBeenCalledWith('owe')
  })

  it('tapping "Te deben" opens the debts on the "Me deben" tab', async () => {
    const { user, onOpenDebts } = renderScreen()
    await user.click(screen.getByRole('button', { name: 'Ver lo que te deben' }))
    expect(onOpenDebts).toHaveBeenCalledWith('owed')
  })

  it('lists the groups with their balance and links', () => {
    renderScreen()
    expect(screen.getByRole('link', { name: /Casa/ })).toHaveAttribute('href', '/grupos/g1')
    expect(screen.getByRole('link', { name: /Casa/ })).toHaveTextContent('te deben')
    expect(screen.getByRole('link', { name: /Brasil/ })).toHaveAttribute('href', '/grupos/g2')
    expect(screen.getByRole('link', { name: /Brasil/ })).toHaveTextContent('debés')
  })

  it('has "Crear grupo" and "Entrar con código" side by side; no "Mis viajes"', () => {
    renderScreen()
    expect(screen.queryByRole('link', { name: 'Mis viajes' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Crear grupo' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entrar con código' })).toHaveAttribute(
      'href',
      '/grupos/unirse',
    )
  })

  it('"Último en <grupo>" only shows with a real last expense', () => {
    renderScreen()
    expect(screen.queryByText(/Último en/)).toBeNull()
  })

  it('asks to review the category of the last expense when it does not fit, opening the group', () => {
    renderScreen(vi.fn(), undefined, {
      groupId: 'g1',
      needsReview: true,
      groupName: 'IJ Society',
      description: 'Remera · dividido entre 3',
      meta: 'Pagaste vos · hoy · Revisá la categoría',
      deltaCents: 0,
      icon: ReceiptText,
    })
    expect(screen.getByRole('link', { name: /Remera/ })).toHaveAttribute('href', '/grupos/g1')
  })

  it('shows the last real expense of the group', () => {
    renderScreen(vi.fn(), undefined, {
      groupId: 'g1',
      groupName: 'Casa',
      description: 'Coto · dividido 50/50',
      meta: 'Pagaste vos · ayer',
      deltaCents: 1_936_000,
      icon: ShoppingCart,
    })
    expect(screen.getByRole('heading', { name: 'Último en Casa' })).toBeInTheDocument()
    expect(screen.getByText('Pagaste vos · ayer')).toBeInTheDocument()
    expect(screen.getByText('+$19.360')).toBeInTheDocument()
  })

  it('the empty state invites to create a group or to enter with a code', () => {
    render(
      <MemoryRouter>
        <GroupsScreen groups={[]} isLoading={false} isError={false} onRetry={vi.fn()} onNewGroup={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Todavía no compartís gastos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Crear grupo' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entrar con un código' })).toHaveAttribute('href', '/grupos/unirse')
  })
})

describe('Hidden groups keep counting in the totals', () => {
  it('the green box adds up the groups I hid too, while the list shows only the visible ones', () => {
    const base = { kind: 'hogar', role: 'member', memberCount: 2, lastActivity: '2026-11-01T00:00:00Z', peopleCount: 2 } as const
    const shown = { ...base, id: 'a', name: 'Amigos', myNetCents: 10_000_00 }
    const hidden = { ...base, id: 'b', name: 'Depto', myNetCents: -30_000_00, hiddenAt: '2026-11-02T00:00:00Z' }
    render(
      <MemoryRouter>
        <GroupsScreen groups={[shown]} totalsFrom={[shown, hidden]} isLoading={false} isError={false} onRetry={vi.fn()} onNewGroup={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByText('Amigos')).toBeInTheDocument()
    expect(screen.queryByText('Depto')).toBeNull()
    expect(screen.getByRole('button', { name: 'Ver lo que debés' })).toHaveTextContent('$30.000')
  })

  it('with every group hidden it is not the "first group" empty state: the debts box is still there', () => {
    const hidden = { id: 'b', name: 'Depto', kind: 'hogar', role: 'member', memberCount: 2, lastActivity: '2026-11-01T00:00:00Z', peopleCount: 2, myNetCents: -5_000_00, hiddenAt: '2026-11-02T00:00:00Z' } as const
    render(
      <MemoryRouter>
        <GroupsScreen groups={[]} totalsFrom={[hidden]} isLoading={false} isError={false} onRetry={vi.fn()} onNewGroup={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Ver lo que debés' })).toHaveTextContent('$5.000')
  })
})

describe('Grupos: swipe actions of a row', () => {
  function renderSwipe(groups: ListedGroup[]) {
    const onRemove = vi.fn()
    render(
      <MemoryRouter>
        <GroupsScreen groups={groups} isLoading={false} isError={false} onRetry={vi.fn()} onNewGroup={vi.fn()} onRemove={onRemove} />
      </MemoryRouter>,
    )
    return { onRemove }
  }

  it('offers "Eliminar" to administrators and "Salir del grupo" to everybody else, as real buttons that only open the confirmation', async () => {
    const { onRemove } = renderSwipe([group(), group({ id: 'g2', name: 'Brasil', role: 'member' })])
    expect(screen.queryByRole('button', { name: /Archivar/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /para mí/ })).toBeNull()
    expect(onRemove).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Salir de Brasil' }))
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'g2' }))
    await userEvent.click(screen.getByRole('button', { name: 'Eliminar Casa' }))
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }))
  })
})

describe('Grupos: bell', () => {
  function renderBell(noticeCount?: number) {
    render(
      <MemoryRouter>
        <GroupsScreen groups={[group()]} isLoading={false} isError={false} onRetry={vi.fn()} onNewGroup={vi.fn()} noticeCount={noticeCount} />
      </MemoryRouter>,
    )
  }
  it('shows only the notices of groups and how many are unread', () => {
    renderBell(3)
    const bell = screen.getByRole('link', { name: 'Avisos de grupos, 3 sin leer' })
    expect(bell).toHaveAttribute('href', '/grupos/avisos')
    expect(bell).toHaveTextContent('3')
  })
  it('has no badge when everything is read, and no bell when the count is not given', () => {
    renderBell(0)
    expect(screen.getByRole('link', { name: 'Avisos de grupos' })).not.toHaveTextContent(/\d/)
  })
  it('is not drawn without the count', () => {
    renderBell(undefined)
    expect(screen.queryByRole('link', { name: /Avisos de grupos/ })).toBeNull()
  })
})

describe('Grupos: "Sin gastos" only when nothing was recorded', () => {
  it('a group with one member and expenses (zero balance) is "Al día", not "Sin gastos"', () => {
    renderScreen(vi.fn(), [group({ id: 'solo', name: 'Solo yo', memberCount: 1, peopleCount: 1, hasActivity: true })])
    expect(screen.getByText('Al día')).toBeInTheDocument()
    expect(screen.queryByText('Sin gastos')).toBeNull()
  })

  it('says "Sin gastos" for a group with no expense or payment, whatever its size', () => {
    renderScreen(vi.fn(), [
      group({ id: 'a', name: 'Vacío uno', memberCount: 1, peopleCount: 1, hasActivity: false }),
      group({ id: 'b', name: 'Vacío tres', hasActivity: false }),
    ])
    expect(screen.getAllByText('Sin gastos')).toHaveLength(2)
  })

  it('while it is still being checked it does not claim "Sin gastos"', () => {
    renderScreen(vi.fn(), [group({ id: 'c', name: 'Cargando', memberCount: 1, peopleCount: 1 })])
    expect(screen.queryByText('Sin gastos')).toBeNull()
  })

  it('the subtitle agrees with the number of people', () => {
    renderScreen(vi.fn(), [group({ id: 'd', name: 'Dos', peopleCount: 2 }), group({ id: 'e', name: 'Tres', peopleCount: 5 })])
    expect(screen.getByText('Hogar · 2 personas')).toBeInTheDocument()
    expect(screen.getByText('Hogar · 5 personas')).toBeInTheDocument()
  })
})

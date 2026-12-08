import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { Transaction } from '../domain/transaction'
import { MovementSummarySheet } from './MovementSummarySheet'

vi.mock('@/features/groups/api/useGroupLedger', () => ({
  useGroupLedger: () => ({
    ledger: {
      people: [
        { id: 'me', name: 'Vos' },
        { id: 'beto', name: 'Beto' },
      ],
      expenses: [
        {
          id: 'se1',
          payers: [{ personId: 'me', cents: 300_000 }],
          shares: [
            { personId: 'me', cents: 150_000 },
            { personId: 'beto', cents: 150_000 },
          ],
          methodLabel: 'entre 2',
        },
      ],
    },
  }),
}))

vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: [] }) }))
vi.mock('../api/useTransactions', () => ({ useLinkTransactionToTrip: () => ({ mutateAsync: vi.fn(), isPending: false }) }))

const tx = (over: Partial<Transaction> = {}): Transaction =>
  ({
    id: 't1', kind: 'expense', amountCents: 15_000_00, occurredOn: '2026-11-20', note: 'Coto', accountId: 'a', categoryId: 'c',
    installmentPlanId: null, installmentNumber: null, installmentsTotal: null, sharedExpenseId: null, groupId: null, createdAt: '2026-11-20T10:00:00Z', ...over,
  }) as Transaction

function setup(t: Transaction, over: { groupName?: string | null } = {}) {
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  render(
    <MemoryRouter>
      <MovementSummarySheet
        transaction={t}
        category={{ id: 'c', name: 'Súper', icon: 'ShoppingCart', color: '#000' } as never}
        accountName="Banco"
        groupName={over.groupName ?? null}
        onClose={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </MemoryRouter>,
  )
  return { onEdit, onDelete, user: userEvent.setup() }
}

const mpIds = vi.hoisted(() => ({ ids: new Set<string>() }))
vi.mock('@/features/mpImport/api/useMpImport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/mpImport/api/useMpImport')>()),
  useMpImportedIds: () => mpIds.ids,
}))

describe('MovementSummarySheet: Mercado Pago avatar', () => {
  afterEach(() => { mpIds.ids = new Set() })

  it('shows the Mercado Pago logo for an imported expense, keeping the category row', () => {
    mpIds.ids = new Set(['t1'])
    setup(tx())
    expect(screen.getByRole('img', { name: 'Mercado Pago' })).toBeInTheDocument()
    expect(screen.getByText('Súper')).toBeInTheDocument()
  })

  it('keeps the category icon when it is not imported, and for savings moves', () => {
    setup(tx())
    expect(screen.queryByRole('img', { name: 'Mercado Pago' })).toBeNull()
    mpIds.ids = new Set(['t1'])
    setup(tx({ kind: 'savings_out' }))
    expect(screen.queryAllByRole('img', { name: 'Mercado Pago' })).toHaveLength(0)
  })
})

describe('MovementSummarySheet: brand logos', () => {
  afterEach(() => { mpIds.ids = new Set() })

  it('shows the brand logo with the Mercado Pago badge when imported, keeping the category row', () => {
    mpIds.ids = new Set(['t1'])
    setup(tx({ note: 'Uber Eats' }))
    expect(screen.getByRole('img', { name: 'Uber, pagado con Mercado Pago' })).toHaveClass('size-12')
    expect(screen.getByText('Súper')).toBeInTheDocument()
  })

  it('shows only the brand logo when not imported, and never on savings moves', () => {
    setup(tx({ note: 'Spotify' }))
    expect(screen.getByRole('img', { name: 'Spotify' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Mercado Pago' })).toBeNull()
  })

  it('keeps the icon of a savings move even with a brand name', () => {
    setup(tx({ kind: 'savings_out', note: 'Netflix' }))
    expect(screen.queryByRole('img', { name: 'Netflix' })).toBeNull()
  })
})

describe('MovementSummarySheet', () => {
  it('shows what the movement is with only real data, and Editar / Eliminar', async () => {
    const { onEdit, onDelete, user } = setup(tx())
    const dialog = screen.getByRole('dialog', { name: 'Resumen del movimiento' })
    expect(within(dialog).getByText('Coto')).toBeInTheDocument()
    expect(within(dialog).getByText('Gasto')).toBeInTheDocument()
    expect(within(dialog).getByText('Banco')).toBeInTheDocument()
    expect(within(dialog).getByText('Súper')).toBeInTheDocument()
    expect(within(dialog).queryByText('Grupo')).toBeNull()
    expect(within(dialog).queryByText('Nota')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Editar' }))
    expect(onEdit).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Eliminar' }))
    expect(onDelete).toHaveBeenCalled()
  })

  it('a movement paid from savings offers to change the name instead of editing', async () => {
    const { onEdit, user } = setup(tx({ accountId: null, funding: 'savings' }))
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Cambiar nombre' }))
    expect(onEdit).toHaveBeenCalled()
  })

  it('a group expense shows the group, who took part and what each one owes; it is managed from the group', () => {
    setup(tx({ kind: 'shared_payment', groupId: 'g1', sharedExpenseId: 'se1', note: 'Asado' }), { groupName: 'IJ Society' })
    expect(screen.getByText('IJ Society')).toBeInTheDocument()
    const split = screen.getByRole('region', { name: 'División del gasto' })
    expect(within(split).getByText(/Pagó Vos · entre 2/)).toBeInTheDocument()
    expect(within(split).getByText('Beto')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver en el grupo' })).toHaveAttribute('href', '/grupos/g1')
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull()
  })

  it('names the type of a movement that is not income or expense', () => {
    setup(tx({ kind: 'adjustment_out', note: null }))
    expect(screen.getAllByText('Ajuste de saldo').length).toBeGreaterThan(0)
  })
})

describe('MovementSummarySheet with savings movements', () => {
  it.each([
    ['savings_out', 'Ahorro'],
    ['savings_in', 'Retiro de ahorro'],
  ] as const)('%s is not editable or deletable and points to Ahorros y metas', (kind, label) => {
    setup(tx({ kind, note: null, categoryId: null }))
    const dialog = screen.getByRole('dialog', { name: 'Resumen del movimiento' })
    expect(within(dialog).getAllByText(label).length).toBeGreaterThan(0)
    expect(within(dialog).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Se gestiona desde Ahorros y metas/)).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Ir a Ahorros y metas' })).toHaveAttribute('href', '/ahorros-y-metas')
  })
})

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import type { GroupRecurring, MyGroup, RecurringOccurrence } from '@/features/groups/domain/group'
import { HiddenAmountsContext } from '@/shared/ui/hiddenAmountsContext'
import { ToastProvider } from '@/shared/ui/Toast'
import { GroupRecurringSection } from './GroupRecurringSection'

const state = vi.hoisted(() => ({
  groups: [] as unknown[],
  recurring: {} as Record<string, unknown[]>,
  occurrences: {} as Record<string, unknown[]>,
  confirm: vi.fn(),
}))

vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('@/features/groups/api/useGroups', () => ({
  useMyGroups: () => ({ data: state.groups, isLoading: false, isError: false }),
  useConfirmOccurrence: () => ({ mutateAsync: state.confirm, isPending: false }),
}))
vi.mock('@/features/groups/api/groupsRepository', () => ({
  processGroupRecurring: vi.fn().mockResolvedValue(undefined),
  listGroupRecurring: (id: string) => Promise.resolve(state.recurring[id] ?? []),
  listRecurringOccurrences: (id: string) => Promise.resolve(state.occurrences[id] ?? []),
}))
vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    data: [
      { id: 'acc1', name: 'Galicia', kind: 'bank', balanceCents: 1_000_000_00 },
      { id: 'acc2', name: 'Visa', kind: 'credit_card', balanceCents: 0 },
    ],
    isLoading: false,
  }),
}))

const group = (id: string, name: string, kind = 'hogar'): MyGroup =>
  ({ id, name, kind, role: 'member', memberCount: 3, myNetCents: 0, lastActivity: '2026-12-01T00:00:00Z' }) as MyGroup
const rec = (over: Partial<GroupRecurring> = {}): GroupRecurring => ({
  id: 'r1', name: 'Edesur', templateSlug: 'hogar', amountCents: 90_000_00, period: 'monthly', anchorOn: '2026-12-10',
  nextDueOn: '2026-12-10', paidBy: 'me', paidByName: 'Iara', splitMethod: 'equal', status: 'active',
  participants: [{ userId: 'me', name: 'Iara', percent: null }, { userId: 'b', name: 'Jonatan', percent: null }, { userId: 'c', name: 'Cami', percent: null }],
  ...over,
})
const occ = (over: Partial<RecurringOccurrence> = {}): RecurringOccurrence => ({
  id: 'o1', recurringId: 'r1', periodKey: '2026-12-01', dueOn: '2026-12-08', amountCents: 90_000_00, status: 'pending',
  expenseId: null, resolvedAt: null, ...over,
})

function renderSection(hidden = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <HiddenAmountsContext.Provider value={{ hidden, toggle: () => {} }}>
        <ToastProvider>
          <MemoryRouter>
            <Routes>
              <Route path="/" element={<GroupRecurringSection />} />
              <Route path="/grupos/:id/recurrentes" element={<p>pagina recurrentes del grupo</p>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </HiddenAmountsContext.Provider>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  Object.assign(state, { groups: [], recurring: {}, occurrences: {} })
  state.confirm.mockReset().mockResolvedValue(undefined)
})

describe('GroupRecurringSection (De tus grupos)', () => {
  it('shows an empty state when my groups have nothing recurring', async () => {
    state.groups = [group('g1', 'Depto')]
    renderSection()
    expect(await screen.findByText(/Cuando un grupo de Hogar tenga gastos recurrentes/)).toBeInTheDocument()
  })

  it('lists my groups items with a text badge, and never a group I do not belong to', async () => {
    state.groups = [group('g1', 'Depto'), group('g3', 'Viaje', 'viaje')]
    state.recurring = {
      g1: [rec()],
      g3: [rec({ id: 'rv', name: 'Seguro viaje' })], // not a Hogar group: never read
      gForeign: [rec({ id: 'rf', name: 'Gasto ajeno' })], // not in my list: never read
    }
    renderSection()
    expect(await screen.findByText('Edesur')).toBeInTheDocument()
    expect(screen.getByText('Grupo · Depto')).toBeInTheDocument()
    expect(screen.getByText('Todos los meses')).toBeInTheDocument()
    expect(screen.queryByText('Gasto ajeno')).toBeNull()
    expect(screen.queryByText('Seguro viaje')).toBeNull()
  })

  it('payer: shows total and share and offers to register; a tap on the row opens the group item', async () => {
    state.groups = [group('g1', 'Depto')]
    state.recurring = { g1: [rec()] }
    state.occurrences = { g1: [occ()] }
    const user = renderSection()
    const row = (await screen.findByText('Edesur')).closest('li') as HTMLElement
    expect(within(row).getByText(/Lo pagás vos/)).toHaveTextContent('.000')
    expect(within(row).getByText(/Lo pagás vos/)).toHaveTextContent('tu parte')
    expect(within(row).getByText(/Para registrar/)).toBeInTheDocument()
    await user.click(within(row).getByRole('link', { name: /Edesur, grupo Depto/ }))
    expect(screen.getByText('pagina recurrentes del grupo')).toBeInTheDocument()
  })

  it('participant who does not pay: informational share, who pays and a link to the group, no pay button', async () => {
    state.groups = [group('g1', 'Depto')]
    state.recurring = { g1: [rec({ paidBy: 'b', paidByName: 'Jonatan' })] }
    state.occurrences = { g1: [occ()] }
    renderSection()
    const row = (await screen.findByText('Edesur')).closest('li') as HTMLElement
    expect(within(row).getByText(/Te corresponde/)).toHaveTextContent('lo paga Jonatan')
    expect(within(row).getByText(/Te corresponde/)).toHaveTextContent('.000')
    expect(within(row).queryByRole('button', { name: /Registrar pago/ })).toBeNull()
    expect(within(row).getByRole('link', { name: 'Ver saldos del grupo' })).toHaveAttribute('href', '/grupos/g1')
  })

  it('registering needs an account, says where it is deducted from and sends it', async () => {
    state.groups = [group('g1', 'Depto')]
    state.recurring = { g1: [rec()] }
    state.occurrences = { g1: [occ()] }
    const user = renderSection()
    await user.click(await screen.findByRole('button', { name: 'Registrar pago de Edesur' }))
    const sheet = await screen.findByRole('dialog')
    const submit = within(sheet).getByRole('button', { name: 'Registrar pago' })
    expect(submit).toBeDisabled()
    await user.selectOptions(within(sheet).getByLabelText('Cuenta o tarjeta'), 'acc1')
    expect(within(sheet).getByRole('status')).toHaveTextContent('Se descuenta de Galicia')
    await user.click(submit)
    await waitFor(() =>
      expect(state.confirm).toHaveBeenCalledWith({ occurrenceId: 'o1', amountCents: null, payerAccountId: 'acc1' }),
    )
  })

  it('hides amounts when the user chose so', async () => {
    state.groups = [group('g1', 'Depto')]
    state.recurring = { g1: [rec()] }
    renderSection(true)
    const row = (await screen.findByText('Edesur')).closest('li') as HTMLElement
    expect(row).not.toHaveTextContent('90.000')
    expect(row).toHaveTextContent('••••')
  })
})

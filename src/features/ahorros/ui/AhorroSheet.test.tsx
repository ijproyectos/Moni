import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/shared/ui/Toast'
import type { AhorroEntry } from '../domain/ahorros'
import { AhorroSheet } from './AhorroSheet'

const state = vi.hoisted(() => ({
  entries: [] as unknown[],
  overview: undefined as unknown,
  accounts: undefined as unknown,
  create: vi.fn(),
}))
vi.mock('@/features/settings/api/useSecondaryCurrency', () => ({
  useSecondaryCurrency: () => ({ usesUsd: true }),
}))
vi.mock('../api/useAhorros', () => ({
  useAhorros: () => ({ data: state.entries }),
  useCreateAhorro: () => ({ mutateAsync: state.create, isPending: false }),
}))
vi.mock('@/features/accounts/api/useAccounts', () => ({ useAccounts: () => ({ data: state.accounts }) }))
vi.mock('@/features/goals/api/useSavings', () => ({ useSavings: () => ({ data: state.overview }) }))

const account = (id: string, balanceCents: number) => ({ id, name: id, kind: 'bank', archivedAt: null, balanceCents })
const ovAccount = (id: string, balanceCents: number, reservedCents: number) => ({
  id, name: id, kind: 'bank', archived: false, balanceCents, reservedCents, freeCents: balanceCents - reservedCents,
})
const entry = (over: Partial<AhorroEntry>): AhorroEntry => ({
  id: 'e', currency: 'ARS', kind: 'deposit', amountCents: 0, occurredOn: '2026-11-01', note: null, accountId: null, status: 'posted', createdAt: '', ...over,
})

function setup() {
  render(
    <ToastProvider>
      <AhorroSheet kind="deposit" onClose={vi.fn()} />
    </ToastProvider>,
  )
  return userEvent.setup()
}

describe('AhorroSheet cap', () => {
  beforeEach(() => {
    state.create.mockReset()
    state.create.mockResolvedValue('id')
    state.entries = []
    state.accounts = [account('a1', 10_000_00)]
    state.overview = { accounts: [ovAccount('a1', 10_000_00, 0)], goals: [], movements: [], today: '2026-12-03' }
  })

  it('shows registered and free money, and blocks saving more than the free total with no account', async () => {
    const user = setup()
    expect(screen.getByText(/registrado/)).toHaveTextContent('Tenés registrado $10.000 · libre para ahorrar $10.000')
    await user.type(screen.getByLabelText('Importe'), '25000')
    expect(screen.getByRole('alert')).toHaveTextContent('Te pasás por $15.000: solo tenés $10.000 libres')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('deducts what was already saved without an account (opening balance excluded)', async () => {
    state.entries = [entry({ amountCents: 8_000_00 }), entry({ id: 'o', kind: 'opening', amountCents: 50_000_00 })]
    const user = setup()
    expect(screen.getByText(/registrado/)).toHaveTextContent('libre para ahorrar $2.000')
    await user.type(screen.getByLabelText('Importe'), '2500')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('lets a deposit that fits go through', async () => {
    const user = setup()
    await user.type(screen.getByLabelText('Importe'), '10000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(state.create).toHaveBeenCalledTimes(1)
  })

  it('uses the chosen account free amount instead of the total', async () => {
    state.accounts = [account('a1', 10_000_00), account('a2', 50_000_00)]
    state.overview = { accounts: [ovAccount('a1', 10_000_00, 4_000_00), ovAccount('a2', 50_000_00, 0)], goals: [], movements: [], today: '2026-12-03' }
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'a1' }))
    expect(screen.getByText(/registrado/)).toHaveTextContent('libre para ahorrar $6.000')
    await user.type(screen.getByLabelText('Importe'), '7000')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('fails open with no hint while the figures are still loading', async () => {
    state.overview = undefined
    const user = setup()
    expect(screen.queryByText(/registrado/)).toBeNull()
    await user.type(screen.getByLabelText('Importe'), '99999')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled()
  })
})

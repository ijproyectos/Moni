import { render, screen, within } from '@testing-library/react'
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

const account = (id: string, balanceCents: number, kind = 'bank') => ({ id, name: id, kind, archivedAt: null, balanceCents })
const ovAccount = (id: string, balanceCents: number, reservedCents: number, kind = 'bank') => ({
  id, name: id, kind, archived: false, balanceCents, reservedCents, freeCents: balanceCents - reservedCents,
})
const entry = (over: Partial<AhorroEntry>): AhorroEntry => ({
  id: 'e', currency: 'ARS', kind: 'deposit', amountCents: 0, occurredOn: '2026-11-01', note: null, accountId: null, status: 'posted', createdAt: '', ...over,
})

function setup(kind: 'deposit' | 'withdrawal' | 'opening' = 'deposit') {
  render(
    <ToastProvider>
      <AhorroSheet kind={kind} onClose={vi.fn()} />
    </ToastProvider>,
  )
  return userEvent.setup()
}

const ACCOUNT_COPY =
  'Sale de tu cuenta y cuenta como egreso del mes. Si lo retirás, vuelve a tu cuenta sin sumar como ingreso.'

describe('AhorroSheet', () => {
  beforeEach(() => {
    state.create.mockReset()
    state.create.mockResolvedValue('id')
    state.entries = []
    state.accounts = [account('a1', 10_000_00), account('a2', 50_000_00)]
    state.overview = {
      accounts: [ovAccount('a1', 10_000_00, 4_000_00), ovAccount('a2', 50_000_00, 0)],
      goals: [],
      movements: [],
      today: '2026-12-03',
    }
  })

  it('a pesos deposit offers only real accounts (no "Ninguna") and explains the effect', () => {
    setup()
    const group = screen.getByRole('group', { name: 'Cuenta' })
    expect(within(group).queryByRole('button', { name: 'Ninguna' })).toBeNull()
    expect(within(group).getByRole('button', { name: 'a1' })).toBeInTheDocument()
    expect(screen.getByText(ACCOUNT_COPY)).toBeInTheDocument()
  })

  it('requires an account: with none chosen nothing is sent and the way out is "Lo que ya tenía"', async () => {
    const user = setup()
    await user.type(screen.getByLabelText('Importe'), '1000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Elegí de qué cuenta sale la plata')
    expect(screen.getByRole('alert')).toHaveTextContent('Lo que ya tenía')
    expect(state.create).not.toHaveBeenCalled()
  })

  it('shows the free money of the chosen account and blocks going over it', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'a1' }))
    expect(screen.getByText(/libres$/)).toHaveTextContent('En a1 tenés $6.000 libres')
    await user.type(screen.getByLabelText('Importe'), '7000')
    expect(screen.getByRole('alert')).toHaveTextContent('Te pasás por $1.000: solo tenés $6.000 libres')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled()
  })

  it('sends a deposit that fits with the chosen account', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'a2' }))
    await user.type(screen.getByLabelText('Importe'), '10000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'deposit', currency: 'ARS', amountCents: 10_000_00, accountId: 'a2' }),
    )
  })

  it('a wallet shows no figure and no client cap: the server decides', async () => {
    state.accounts = [account('w1', 1_000_00, 'wallet')]
    state.overview = { accounts: [ovAccount('w1', 1_000_00, 0, 'wallet')], goals: [], movements: [], today: '2026-12-03' }
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'w1' }))
    expect(screen.queryByText(/libres/)).toBeNull()
    await user.type(screen.getByLabelText('Importe'), '99999')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(state.create).toHaveBeenCalledTimes(1)
  })

  it('"Lo que ya tenía" records existing savings as an opening entry with no account', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Lo que ya tenía' }))
    expect(screen.queryByRole('group', { name: 'Cuenta' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Saldo inicial' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Importe'), '50000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'opening', amountCents: 50_000_00, accountId: null }),
    )
  })

  it('a withdrawal picks any usable account, is capped by the pesos saved and sends the destination', async () => {
    state.entries = [entry({ id: 'o', kind: 'opening', amountCents: 20_000_00 })]
    const user = setup('withdrawal')
    const group = screen.getByRole('group', { name: 'Cuenta' })
    expect(within(group).getByRole('button', { name: 'a1' })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: 'a2' })).toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: 'a2' }))
    await user.type(screen.getByLabelText('Importe'), '25000')
    expect(screen.getByRole('alert')).toHaveTextContent('No tenés tanto ahorrado: tenés $20.000')
    expect(screen.getByRole('button', { name: 'Retirar' })).toBeDisabled()
    await user.clear(screen.getByLabelText('Importe'))
    await user.type(screen.getByLabelText('Importe'), '15000')
    await user.click(screen.getByRole('button', { name: 'Retirar' }))
    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'withdrawal', amountCents: 15_000_00, accountId: 'a2' }),
    )
  })

  it.each([
    ['account_required', 'Elegí de qué cuenta sale la plata'],
    ['savings_movement_locked', 'no desde Actividad'],
    ['not_enough_free_money', 'no tiene dinero libre suficiente'],
    ['would_go_negative', 'quedarían en negativo'],
    ['account_archived', 'cambiala antes de retirar o archivarla'],
    ['not_enough_saved_in_account', 'parte de lo ahorrado está reservado en otra cuenta'],
    ['reserve_would_be_negative', 'ese aporte ya se retiró en parte'],
    ['goal_account_changed', 'Probá de nuevo'],
  ])('maps the %s server error to a clear message', async (code, text) => {
    state.create.mockRejectedValueOnce({ message: code })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'a2' }))
    await user.type(screen.getByLabelText('Importe'), '1000')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })

  it('fails open with no figure while the numbers are still loading', async () => {
    state.overview = undefined
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'a1' }))
    expect(screen.queryByText(/libres/)).toBeNull()
    await user.type(screen.getByLabelText('Importe'), '99999')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled()
  })
})

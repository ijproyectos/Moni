import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/shared/ui/Toast'
import { makeGoal, makeSavingsAccount } from '../domain/testing'
import { GoalMoneySheet } from './GoalMoneySheet'

const deposit = vi.hoisted(() => vi.fn().mockResolvedValue('m'))
const withdraw = vi.hoisted(() => vi.fn().mockResolvedValue('m'))
vi.mock('../api/useSavings', () => ({
  useAddDeposit: () => ({ mutateAsync: deposit, isPending: false }),
  useWithdrawReserve: () => ({ mutateAsync: withdraw, isPending: false }),
}))

function setup(
  mode: 'deposit' | 'withdraw',
  goal = makeGoal(),
  account: ReturnType<typeof makeSavingsAccount> | undefined = makeSavingsAccount(),
  usdFreeCents = 0,
) {
  const onClose = vi.fn()
  render(
    <ToastProvider>
      <GoalMoneySheet goal={goal} account={account} usdFreeCents={usdFreeCents} mode={mode} onClose={onClose} />
    </ToastProvider>,
  )
  return { onClose, user: userEvent.setup() }
}

describe('GoalMoneySheet', () => {
  beforeEach(() => [deposit, withdraw].forEach((f) => f.mockClear()))

  it('reserves an amount and says it leaves the account as an expense', async () => {
    const { user, onClose } = setup('deposit')
    expect(screen.getByText(/libres$/)).toHaveTextContent('En Galicia tenés $120.000 libres')
    expect(screen.getByText(/cuenta como egreso del mes/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Monto a reservar'), '10000')
    await user.click(screen.getByRole('button', { name: /^Reservar/ }))
    await waitFor(() => expect(deposit).toHaveBeenCalledTimes(1))
    const call = deposit.mock.calls[0]?.[0]
    expect(call).toMatchObject({ goalId: 'g1', amountCents: 10_000_00 })
    expect(call.requestKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(onClose).toHaveBeenCalled()
  })

  it('blocks a deposit above the free amount with the exact excess', async () => {
    const { user } = setup('deposit')
    await user.type(screen.getByLabelText('Monto a reservar'), '130000')
    expect(screen.getByRole('alert')).toHaveTextContent('Te pasás por $10.000: solo tenés $120.000 libres en Galicia')
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeDisabled()
  })

  it('starts from the suggested amount when there is one, and works without it', () => {
    setup('deposit', makeGoal({ suggestedCents: 30_000_00 }))
    expect(screen.getByLabelText('Monto a reservar')).toHaveValue('30.000')
  })

  it('works with no suggested amount: starts empty and the button waits for an amount', () => {
    setup('deposit')
    expect(screen.getByLabelText('Monto a reservar')).toHaveValue('')
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeDisabled()
  })

  it('more than the free money: shows the free amount and corrects the importe with one tap', async () => {
    const { user } = setup('deposit', makeGoal(), makeSavingsAccount({ freeCents: 20_000_00 }))
    await user.type(screen.getByLabelText('Monto a reservar'), '50000')
    expect(screen.getByRole('alert')).toHaveTextContent('Te pasás por $30.000: solo tenés $20.000 libres')
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Usar $20.000' }))
    expect(screen.getByLabelText('Monto a reservar')).toHaveValue('20.000')
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^Reservar/ }))
    await waitFor(() =>
      expect(deposit).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 20_000_00 })),
    )
  })

  it('an account with no free money says so and offers nothing to use', async () => {
    const { user } = setup('deposit', makeGoal(), makeSavingsAccount({ freeCents: -10_000_00 }))
    await user.type(screen.getByLabelText('Monto a reservar'), '100')
    expect(screen.getByRole('alert')).toHaveTextContent('no tiene dinero libre')
    expect(screen.queryByRole('button', { name: /^Usar/ })).toBeNull()
  })

  it('a wallet shows no figure and is not capped by the client', async () => {
    const { user } = setup('deposit', makeGoal(), makeSavingsAccount({ kind: 'wallet', freeCents: 1_000_00 }))
    expect(screen.queryByText(/libres$/)).toBeNull()
    await user.type(screen.getByLabelText('Monto a reservar'), '5000')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeEnabled()
  })

  it.each([
    ['account_required', 'Elegí de qué cuenta sale la plata'],
    ['account_archived', 'Esa cuenta está archivada'],
    ['would_go_negative', 'quedarían en negativo'],
    ['savings_movement_locked', 'no desde Actividad'],
  ])('maps the %s error to a clear message', async (code, text) => {
    deposit.mockRejectedValueOnce({ message: code })
    const { user } = setup('deposit')
    await user.type(screen.getByLabelText('Monto a reservar'), '1000')
    await user.click(screen.getByRole('button', { name: /^Reservar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })

  it('a double tap reserves once', async () => {
    const { user } = setup('deposit')
    await user.type(screen.getByLabelText('Monto a reservar'), '1000')
    await user.dblClick(screen.getByRole('button', { name: /^Reservar/ }))
    await waitFor(() => expect(deposit).toHaveBeenCalled())
    expect(deposit).toHaveBeenCalledTimes(1)
  })

  it('a goal whose account is no longer available cannot take money', () => {
    setup('deposit', makeGoal({ accountUsable: false }))
    expect(screen.getByRole('alert')).toHaveTextContent('ya no está disponible')
    expect(screen.getByRole('button', { name: /^Reservar/ })).toBeDisabled()
  })

  it('shows a server error in plain words and lets the person retry', async () => {
    deposit.mockRejectedValueOnce({ message: 'not_enough_free_money' })
    const { user } = setup('deposit')
    await user.type(screen.getByLabelText('Monto a reservar'), '1000')
    await user.click(screen.getByRole('button', { name: /^Reservar/ }))
    expect(await screen.findByText(/no tiene dinero libre suficiente/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Reservar/ }))
    await waitFor(() => expect(deposit).toHaveBeenCalledTimes(2))
  })

  it('withdraws up to what the goal has and explains it goes back to the account', async () => {
    const { user } = setup('withdraw', makeGoal({ reservedCents: 30_000_00 }))
    expect(screen.getByText(/Reservado en esta meta:/)).toHaveTextContent('$30.000')
    expect(screen.getByText(/vuelve a tu cuenta sin sumar como ingreso/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Monto a liberar'), '40000')
    expect(screen.getByRole('alert')).toHaveTextContent('reservados $30.000')
    await user.click(screen.getByRole('button', { name: 'Usar $30.000' }))
    await user.click(screen.getByRole('button', { name: /^Retirar/ }))
    await waitFor(() =>
      expect(withdraw).toHaveBeenCalledWith(
        expect.objectContaining({ goalId: 'g1', amountCents: 30_000_00 }),
      ),
    )
    expect(deposit).not.toHaveBeenCalled()
  })

  describe('dollar goal', () => {
    const usdGoal = makeGoal({ id: 'u1', currency: 'USD', accountId: null, accountName: '', accountKind: null })

    it('reserves inside the dollar savings: free dollars in US$, no account, no expense wording', async () => {
      const { user } = setup('deposit', usdGoal, undefined, 350_00)
      expect(screen.getByText(/libres$/)).toHaveTextContent('En tus ahorros en dólares tenés US$')
      expect(screen.queryByText(/egreso del mes/)).toBeNull()
      await user.type(screen.getByLabelText('Monto a reservar'), '100')
      await user.click(screen.getByRole('button', { name: /^Reservar/ }))
      await waitFor(() => expect(deposit).toHaveBeenCalledTimes(1))
      expect(deposit.mock.calls[0]?.[0]).toMatchObject({ goalId: 'u1', amountCents: 100_00, currency: 'USD', addToSavings: false })
    })

    it('blocks more than the free dollars unless they are also added to the savings', async () => {
      const { user } = setup('deposit', usdGoal, undefined, 50_00)
      await user.type(screen.getByLabelText('Monto a reservar'), '80')
      expect(screen.getByRole('alert')).toHaveTextContent('Te pasás por')
      expect(screen.getByRole('button', { name: /^Reservar/ })).toBeDisabled()
      await user.click(screen.getByRole('checkbox'))
      expect(screen.getByRole('button', { name: /^Reservar/ })).toBeEnabled()
      await user.click(screen.getByRole('button', { name: /^Reservar/ }))
      await waitFor(() => expect(deposit).toHaveBeenCalledTimes(1))
      expect(deposit.mock.calls[0]?.[0]).toMatchObject({ currency: 'USD', addToSavings: true })
    })
  })
})

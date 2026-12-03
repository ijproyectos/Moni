import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAccount } from '@/features/accounts/domain/testing'
import type { GroupMember } from '../domain/group'
import { SharedExpenseForm } from './SharedExpenseForm'

const ME = '00000000-0000-4000-8000-00000000000a'
const BETO = '00000000-0000-4000-8000-00000000000b'
const DANI = '00000000-0000-4000-8000-00000000000c'

const member = (userId: string, displayName: string): GroupMember => ({
  userId,
  displayName,
  avatarUrl: null,
  role: 'member',
  joinedAt: '2026-10-01T00:00:00Z',
  leftAt: null,
})
const members = [member(ME, 'Ana'), member(BETO, 'Beto'), member(DANI, 'Dani')]

function setup() {
  const onSubmit = vi.fn()
  render(
    <SharedExpenseForm
      members={members}
      meId={ME}
      templates={[]}
      accounts={[]}
      isSubmitting={false}
      submitError={null}
      onSubmit={onSubmit}
    />,
  )
  return { onSubmit, user: userEvent.setup() }
}

describe('SharedExpenseForm', () => {
  it('previews an equal split of 100 with the extra cent on the payer', async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText('Monto'), '100')
    const [first, second, third] = screen.getAllByRole('listitem')
    expect(within(first as HTMLElement).getByText('$33,34')).toBeInTheDocument()
    expect(within(second as HTMLElement).getByText('$33,33')).toBeInTheDocument()
    expect(within(third as HTMLElement).getByText('$33,33')).toBeInTheDocument()
  })

  it('offers only the shared split methods and a single payer when it cannot store records for people without an account', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Partes iguales' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Por porcentaje' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Montos' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Pagaron varios/ })).toBeNull()
  })

  it('submits integer cents and the participants', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Monto'), '100')
    await user.type(screen.getByLabelText('Descripción'), 'Cena')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      amount: 10_000,
      description: 'Cena',
      paidBy: ME,
      splitMethod: 'equal',
      participants: [ME, BETO, DANI],
      percentValues: null,
      payerAccountId: null,
    })
  })

  it('requires percentages to reach 100 and submits them when they do', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Monto'), '100')
    await user.type(screen.getByLabelText('Descripción'), 'Super')
    await user.click(screen.getByRole('button', { name: 'Por porcentaje' }))
    expect(screen.getByText('Suman 100%. Listo.')).toBeInTheDocument()

    const beto = screen.getByLabelText('Porcentaje de Beto')
    await user.clear(beto)
    await user.type(beto, '20')
    expect(screen.getByText('Suman 86,67% de 100%. Faltan 13,33%')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(await screen.findByText('Los porcentajes tienen que sumar 100.')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()

    const dani = screen.getByLabelText('Porcentaje de Dani')
    await user.clear(dani)
    await user.type(dani, '46,66')
    expect(screen.getByText('Suman 100%. Listo.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      splitMethod: 'percent',
      percentValues: [33.34, 20, 46.66],
    })
  })

  it('requires at least one participant', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Monto'), '10')
    await user.type(screen.getByLabelText('Descripción'), 'Algo')
    for (const name of ['Vos', 'Beto', 'Dani']) {
      await user.click(screen.getByRole('checkbox', { name }))
    }
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(
      await screen.findByText('Elegí al menos una persona.', { selector: '[role=alert]' }),
    ).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })
  describe('con alguien sin cuenta', () => {
    const FRAN = 'guest-fran'
    function setupGuest() {
      const onSubmit = vi.fn()
      const onSubmitSimulated = vi.fn()
      render(
        <SharedExpenseForm
          members={members}
          meId={ME}
          templates={[]}
          accounts={[makeAccount({ id: 'gal', name: 'Galicia', kind: 'bank', balanceCents: 1_000_000_00 })]}
          guests={[{ id: FRAN, name: 'Fran', alias: '' }]}
          isSubmitting={false}
          submitError={null}
          onSubmit={onSubmit}
          onSubmitSimulated={onSubmitSimulated}
        />,
      )
      return { onSubmit, onSubmitSimulated, user: userEvent.setup() }
    }

    it('lets the payer take the whole amount from their own account, sent once', async () => {
      const { user, onSubmit, onSubmitSimulated } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      await user.type(screen.getByLabelText('Descripción'), 'Cena')
      await user.click(screen.getByRole('button', { name: /Fecha, categoría y cuenta/ }))
      await user.selectOptions(screen.getByRole('combobox', { name: /Pagado desde/ }), 'gal')
      await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
      await waitFor(() => expect(onSubmitSimulated).toHaveBeenCalledTimes(1))
      expect(onSubmit).not.toHaveBeenCalled()
      const sent = onSubmitSimulated.mock.calls[0]?.[0]
      expect(sent).toMatchObject({
        amountCents: 10_000,
        payerAccountId: 'gal',
        payers: [{ personId: ME, cents: 10_000 }],
      })
      expect(
        sent.shares
          .map((x: { cents: number }) => x.cents)
          .reduce((a: number, b: number) => a + b, 0),
      ).toBe(10_000)
    })

    it('sends no account when none is chosen', async () => {
      const { user, onSubmitSimulated } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      await user.type(screen.getByLabelText('Descripción'), 'Cena')
      await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
      await waitFor(() => expect(onSubmitSimulated).toHaveBeenCalled())
      expect(onSubmitSimulated.mock.calls[0]?.[0].payerAccountId).toBeNull()
    })

    it('splits by exact amounts, tells what is missing or over, and stores only positive shares', async () => {
      const { user, onSubmitSimulated } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      await user.type(screen.getByLabelText('Descripción'), 'Asado')
      await user.click(screen.getByRole('button', { name: 'Por monto' }))
      const edit = async (label: string, value: string) => {
        const field = screen.getByLabelText(label)
        await user.clear(field)
        if (value) await user.type(field, value)
      }
      await edit('Parte de Vos', '40')
      expect(screen.getByText(/Te pasás/)).toBeInTheDocument()
      await edit('Parte de Beto', '10')
      await edit('Parte de Dani', '50')
      await edit('Parte de Fran', '')
      expect(screen.getByText(/Listo\./)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
      await waitFor(() => expect(onSubmitSimulated).toHaveBeenCalledTimes(1))
      const sent = onSubmitSimulated.mock.calls[0]?.[0]
      expect(sent.shares).toEqual([
        { personId: ME, cents: 4_000 },
        { personId: BETO, cents: 1_000 },
        { personId: DANI, cents: 5_000 },
      ])
    })

    it('refuses amounts that do not add up and says how much is missing', async () => {
      const { user, onSubmitSimulated } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      await user.type(screen.getByLabelText('Descripción'), 'Asado')
      await user.click(screen.getByRole('button', { name: 'Por monto' }))
      const vos = screen.getByLabelText('Parte de Vos')
      await user.clear(vos)
      await user.type(vos, '10')
      expect(screen.getByText(/Faltan/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
      expect(await screen.findByText(/Faltan .*las partes tienen que sumar/)).toBeInTheDocument()
      expect(onSubmitSimulated).not.toHaveBeenCalled()
    })

    it('splits by percentage with the cents remainder on the payer so shares add up exactly', async () => {
      const { user, onSubmitSimulated } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      await user.type(screen.getByLabelText('Descripción'), 'Cena')
      await user.click(screen.getByRole('button', { name: 'Por porcentaje' }))
      await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
      await waitFor(() => expect(onSubmitSimulated).toHaveBeenCalledTimes(1))
      const sent = onSubmitSimulated.mock.calls[0]?.[0]
      const sum = sent.shares.reduce((a: number, x: { cents: number }) => a + x.cents, 0)
      expect(sum).toBe(10_000)
    })

    it('starts an edited expense on exact amounts when it was not split equally', () => {
      const onSubmitSimulated = vi.fn()
      render(
        <SharedExpenseForm
          members={members}
          meId={ME}
          templates={[]}
          accounts={[]}
          isSubmitting={false}
          submitError={null}
          onSubmit={vi.fn()}
          onSubmitSimulated={onSubmitSimulated}
          initial={{
            id: 'e1',
            source: 'real',
            description: 'Súper',
            amountCents: 10_000,
            payers: [{ personId: ME, cents: 10_000 }],
            shares: [
              { personId: ME, cents: 7_000 },
              { personId: BETO, cents: 3_000 },
            ],
            occurredOn: '2026-11-01',
            templateSlug: null,
            methodLabel: 'por monto',
          }}
        />,
      )
      expect(screen.getByLabelText('Parte de Vos')).toHaveValue('70')
      expect(screen.getByLabelText('Parte de Beto')).toHaveValue('30')
    })

    it('does not talk about "este dispositivo": it is stored in the group', async () => {
      const { user } = setupGuest()
      await user.type(screen.getByLabelText('Monto'), '100')
      expect(screen.queryByText(/este dispositivo/)).toBeNull()
    })
  })
})

const GAL = '11111111-1111-4111-8111-111111111111'
const EFE = '22222222-2222-4222-8222-222222222222'
const MP = '33333333-3333-4333-8333-333333333333'
const VISA = '44444444-4444-4444-8444-444444444444'

describe('SharedExpenseForm: saldo registrado y aviso de saldo', () => {
  const bank = makeAccount({ id: GAL, name: 'Galicia', kind: 'bank', balanceCents: 1_000_00 })
  const cash = makeAccount({ id: EFE, name: 'Efectivo', kind: 'cash', balanceCents: 500_00 })
  const wallet = makeAccount({ id: MP, name: 'Mercado Pago', kind: 'wallet', balanceCents: 10_00 })
  const card = makeAccount({ id: VISA, name: 'Visa', kind: 'credit_card', balanceCents: -90_000_00 })

  function setupBalance(over: { accounts?: ReturnType<typeof makeAccount>[]; accountId?: string | null; initial?: boolean } = {}) {
    const onSubmit = vi.fn()
    render(
      <SharedExpenseForm
        members={members}
        meId={ME}
        templates={[]}
        accounts={over.accounts ?? [bank, cash, wallet, card]}
        isSubmitting={false}
        submitError={null}
        onSubmit={onSubmit}
        defaults={{ payerAccountId: over.accountId ?? null }}
        initial={
          over.initial
            ? {
                id: 'e1',
                source: 'real',
                description: 'Alquiler',
                amountCents: 25_000_00,
                payers: [{ personId: ME, cents: 25_000_00 }],
                shares: [{ personId: ME, cents: 25_000_00 }],
                occurredOn: '2026-11-01',
                templateSlug: null,
                methodLabel: 'entre 1',
              }
            : undefined
        }
      />,
    )
    return { onSubmit, user: userEvent.setup() }
  }

  const fill = async (user: ReturnType<typeof userEvent.setup>, amount: string) => {
    await user.type(screen.getByLabelText('Monto'), amount)
    await user.type(screen.getByLabelText('Descripción'), 'Alquiler')
  }

  it('without an account it says how much is registered (available money: cash, bank and wallet, never cards)', () => {
    setupBalance()
    expect(screen.getByText(/^Tenés registrado/)).toHaveTextContent('1.510')
  })

  it('with an account it shows that account balance instead', () => {
    setupBalance({ accountId: GAL })
    expect(screen.getByText(/^En Galicia tenés/)).toHaveTextContent('1.000')
    expect(screen.queryByText(/^Tenés registrado/)).toBeNull()
  })

  it('warns, without blocking, when what the payer advances exceeds the account balance', async () => {
    const { user, onSubmit } = setupBalance({ accountId: GAL })
    await fill(user, '25000')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(await screen.findByText('Te falta saldo')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Continuar igual' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: 25_000_00, payerAccountId: GAL })
  })

  it('cancelling the warning saves nothing', async () => {
    const { user, onSubmit } = setupBalance({ accountId: GAL })
    await fill(user, '25000')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByText('Te falta saldo')).toBeNull()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('does not warn when the account covers it', async () => {
    const { user, onSubmit } = setupBalance({ accountId: GAL })
    await fill(user, '500')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(screen.queryByText('Te falta saldo')).toBeNull()
  })

  it('shows no balance and no warning for a wallet account', async () => {
    const { user, onSubmit } = setupBalance({ accountId: MP })
    expect(screen.queryByText(/tenés/)).toBeNull()
    await fill(user, '25000')
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(screen.queryByText('Te falta saldo')).toBeNull()
  })

  it('never warns nor shows the hint when editing', async () => {
    const { user, onSubmit } = setupBalance({ accountId: GAL, initial: true })
    expect(screen.queryByText(/tenés/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(screen.queryByText('Te falta saldo')).toBeNull()
  })
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Account } from '@/features/accounts/domain/account'
import { makeAccount } from '@/features/accounts/domain/testing'
import type { Category } from '@/features/categories/domain/category'
import { TransactionForm } from './TransactionForm'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222'
const accounts: Account[] = [makeAccount({ id: ACCOUNT_ID })]
const categories: Category[] = [
  {
    id: CATEGORY_ID,
    kind: 'expense',
    name: 'Comida',
    icon: 'Utensils',
    color: '#E5533D',
    archivedAt: null,
  },
]

function setup() {
  const onSubmit = vi.fn()
  const onCreateCategory = vi.fn()
  render(
    <TransactionForm
      kind="expense"
      accounts={accounts}
      categories={categories}
      isSubmitting={false}
      submitError={null}
      onSubmit={onSubmit}
      onCreateCategory={onCreateCategory}
    />,
  )
  return { onSubmit, onCreateCategory, user: userEvent.setup() }
}

describe('TransactionForm', () => {
  it('calls the free text field "Nombre", not "Nota"', () => {
    setup()
    expect(screen.getByLabelText('Nombre')).toHaveAttribute('placeholder', 'Ej: Supermercado, alquiler')
    expect(screen.queryByLabelText('Nota')).toBeNull()
  })

  it('requires an amount and a category', async () => {
    const { onSubmit, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(await screen.findByText('Ingresá un monto mayor a cero.')).toBeInTheDocument()
    expect(screen.getByText('Elegí una categoría.')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits integer cents with the chosen category and account', async () => {
    const { onSubmit, user } = setup()
    await user.type(screen.getByLabelText('Monto'), '12.500,50')
    await user.type(screen.getByLabelText('Nombre'), 'Almuerzo con el equipo')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: 'expense',
      accountId: ACCOUNT_ID,
      categoryId: CATEGORY_ID,
      amount: 1_250_050,
      note: 'Almuerzo con el equipo',
    })
  })

  it('shows thousands separators while typing and still submits the right cents', async () => {
    const { onSubmit, user } = setup()
    const amount = screen.getByLabelText('Monto') as HTMLInputElement
    await user.type(amount, '1234567')
    expect(amount.value).toBe('1.234.567')
    await user.type(amount, ',5')
    expect(amount.value).toBe('1.234.567,5')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: 123_456_750 })
  })

  it('offers the categories as chips with their icon; the picked one is pressed', async () => {
    const { user } = setup()
    const group = screen.getByRole('group', { name: 'Categoría' })
    const chip = within(group).getByRole('button', { name: 'Comida' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(chip.querySelector('[aria-hidden="true"]')).not.toBeNull()
    await user.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  it('"Nueva" opens the creation flow without selecting anything', async () => {
    const { user, onCreateCategory } = setup()
    await user.click(screen.getByRole('button', { name: 'Nueva categoría' }))
    expect(onCreateCategory).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Comida' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('the amount takes the on-screen keypad and keeps the native date picker for the date', async () => {
    const { onSubmit, user } = setup()
    const amount = screen.getByLabelText('Monto')
    // The custom keypad types; the native keyboard stays closed on the amount only.
    expect(amount).toHaveAttribute('inputmode', 'none')
    expect(screen.getByLabelText('Fecha')).toHaveAttribute('type', 'date')
    const keypad = within(screen.getByRole('group', { name: 'Teclado numérico' }))
    for (const key of ['2', '5', '0', '0', '0']) await user.click(keypad.getByRole('button', { name: key }))
    expect(amount).toHaveValue('25.000')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: 2_500_000 })
  })
})

describe('TransactionForm: phone keyboard', () => {
  it('hides the on-screen keypad while the note (native keyboard) has focus and brings it back after', async () => {
    const { user } = setup()
    expect(screen.getByRole('button', { name: '7' })).toBeInTheDocument()
    await user.click(screen.getByPlaceholderText(/nombre|ej:|Agregar/i))
    expect(screen.queryByRole('button', { name: '7' })).toBeNull()
    await user.click(screen.getByLabelText('Monto'))
    expect(screen.getByRole('button', { name: '7' })).toBeInTheDocument()
  })

  it('does not reserve an empty gap above the save button once the phone keyboard pushes the keypad away', async () => {
    const { user } = setup()
    const footer = screen.getByRole('button', { name: 'Guardar gasto' }).parentElement
    expect(footer).toHaveClass('mt-auto')
    await user.click(screen.getByPlaceholderText(/nombre|ej:|Agregar/i))
    expect(footer).not.toHaveClass('mt-auto')
  })
})

describe('TransactionForm: one tap on Guardar after writing the name', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText('Monto'), '1000')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.type(screen.getByLabelText('Nombre'), 'Panadería')
  }

  it('saves with a single tap and the keypad does not come back under the finger', async () => {
    const { onSubmit, user } = setup()
    await fill(user)
    // The name still has focus (phone keyboard up): no keypad, and the footer sits right under the form.
    expect(screen.queryByRole('button', { name: '7' })).toBeNull()
    const save = screen.getByRole('button', { name: 'Guardar gasto' })
    expect(save.parentElement).not.toHaveClass('mt-auto')
    await user.click(save)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: 1000_00, note: 'Panadería' })
  })

  it('a tap on Guardar does not take the focus away from the name (the keyboard and the layout stay put)', async () => {
    const { user } = setup()
    await fill(user)
    const name = screen.getByLabelText('Nombre')
    expect(name).toHaveFocus()
    await user.pointer({ keys: '[MouseLeft>]', target: screen.getByRole('button', { name: 'Guardar gasto' }) })
    // Still pressed: nothing rearranged yet.
    expect(name).toHaveFocus()
    expect(screen.queryByRole('button', { name: '7' })).toBeNull()
    await user.pointer({ keys: '[/MouseLeft]' })
  })

  it('a blur caused by pressing the footer (iPhone gives no related target) does not rearrange the form', async () => {
    const { user } = setup()
    await fill(user)
    const footer = screen.getByRole('button', { name: 'Guardar gasto' }).parentElement as HTMLElement
    fireEvent.pointerDown(footer)
    fireEvent.blur(screen.getByLabelText('Nombre'), { relatedTarget: null })
    expect(screen.queryByRole('button', { name: '7' })).toBeNull()
    expect(footer).not.toHaveClass('mt-auto')
    fireEvent.pointerUp(window)
  })
})

const OLD_ID = '33333333-3333-4333-8333-333333333333'
const VISA_ID = '44444444-4444-4444-8444-444444444444'
const ARCH_ID = '55555555-5555-4555-8555-555555555555'

describe('TransactionForm: account preselection', () => {
  const OLD = makeAccount({ id: OLD_ID, name: 'Efectivo' })
  const VISA = makeAccount({ id: VISA_ID, name: 'Visa', kind: 'credit_card' })
  const ARCHIVED = makeAccount({ id: ARCH_ID, name: 'Vieja', archivedAt: '2026-01-01T00:00:00Z' })

  function renderWith(props: Partial<Parameters<typeof TransactionForm>[0]>) {
    const onSubmit = vi.fn()
    render(
      <TransactionForm
        kind="expense"
        accounts={[OLD, VISA]}
        categories={categories}
        isSubmitting={false}
        submitError={null}
        onSubmit={onSubmit}
        onCreateCategory={vi.fn()}
        {...props}
      />,
    )
    return onSubmit
  }

  async function submittedAccount(onSubmit: ReturnType<typeof vi.fn>) {
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Monto'), '100')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    return (onSubmit.mock.calls[0]?.[0] as { accountId: string }).accountId
  }

  it('starts on the default account instead of the oldest one', async () => {
    const onSubmit = renderWith({ defaultAccountId: VISA_ID })
    expect(await submittedAccount(onSubmit)).toBe(VISA_ID)
  })

  it('falls back to the oldest account without a default', async () => {
    const onSubmit = renderWith({})
    expect(await submittedAccount(onSubmit)).toBe(OLD_ID)
  })

  it('ignores an archived default', async () => {
    const onSubmit = renderWith({ accounts: [ARCHIVED, OLD, VISA], defaultAccountId: ARCH_ID })
    expect(await submittedAccount(onSubmit)).toBe(OLD_ID)
  })

  it('keeps the draft account over the default', async () => {
    const onSubmit = renderWith({
      defaultAccountId: VISA_ID,
      draft: { amount: '', note: '', categoryId: '', accountId: OLD_ID, occurredOn: '2026-12-01' },
    })
    expect(await submittedAccount(onSubmit)).toBe(OLD_ID)
  })
})

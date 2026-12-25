import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAccount } from '@/features/accounts/domain/testing'
import type { Category } from '@/features/categories/domain/category'
import { makeTransaction } from '../domain/testing'
import type { Transaction } from '../domain/transaction'
import { TransactionForm, type TransactionDraft } from './TransactionForm'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222'
const categories: Category[] = [
  { id: CATEGORY_ID, kind: 'expense', name: 'Comida', icon: 'Utensils', color: '#E5533D', archivedAt: null },
]

function setup(props: { usdRate?: number | null | 'loading'; initial?: Transaction } = { usdRate: 1350 }) {
  const onSubmit = vi.fn()
  const onDraftChange = vi.fn<(d: TransactionDraft) => void>()
  render(
    <TransactionForm
      kind="expense"
      accounts={[makeAccount({ id: ACCOUNT_ID })]}
      categories={categories}
      isSubmitting={false}
      submitError={null}
      onSubmit={onSubmit}
      onDraftChange={onDraftChange}
      onCreateCategory={vi.fn()}
      {...props}
    />,
  )
  return { onSubmit, onDraftChange, user: userEvent.setup() }
}

describe('TransactionForm: dollars', () => {
  it('has no selector when no rate prop is given', () => {
    render(
      <TransactionForm
        kind="expense"
        accounts={[makeAccount({ id: ACCOUNT_ID })]}
        categories={categories}
        isSubmitting={false}
        submitError={null}
        onSubmit={vi.fn()}
        onCreateCategory={vi.fn()}
      />,
    )
    expect(screen.queryByRole('group', { name: 'Moneda' })).toBeNull()
  })

  it('USD changes the prefix and shows the equivalent at the rate', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'US$' }))
    await user.type(screen.getByLabelText('Monto'), '20')
    expect(screen.getByText('≈ $27.000 al dólar tarjeta $1.350')).toBeInTheDocument()
    expect(screen.getByText('US$', { selector: 'span' })).toBeInTheDocument()
  })

  it('without a rate USD is disabled and an alert explains it', () => {
    setup({ usdRate: null })
    expect(screen.getByRole('button', { name: 'US$' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos traer la cotización del dólar. Probá de nuevo.')
  })

  it('while the rate loads USD is disabled without an alert', () => {
    setup({ usdRate: 'loading' })
    expect(screen.getByRole('button', { name: 'US$' })).toBeDisabled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('submits the peso amount with the rate and the original', async () => {
    const { user, onSubmit } = setup()
    await user.click(screen.getByRole('button', { name: 'US$' }))
    await user.type(screen.getByLabelText('Monto'), '20')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      amount: 2_700_000,
      currency: 'USD',
      fxRate: 1350,
      originalAmountCents: 2000,
    })
  })

  it('pesos submit carries no original', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Monto'), '500')
    await user.click(screen.getByRole('button', { name: 'Comida' }))
    await user.click(screen.getByRole('button', { name: 'Guardar gasto' }))
    const values = onSubmit.mock.calls[0]?.[0]
    expect(values.amount).toBe(50_000)
    expect(values.originalAmountCents).toBeUndefined()
    expect(values.fxRate).toBeUndefined()
  })

  it('the draft is always in pesos', async () => {
    const { user, onDraftChange } = setup()
    await user.click(screen.getByRole('button', { name: 'US$' }))
    await user.type(screen.getByLabelText('Monto'), '20')
    expect(onDraftChange.mock.lastCall?.[0].amount).toBe('27.000')
  })

  const stored = () =>
    makeTransaction({
      categoryId: CATEGORY_ID,
      accountId: ACCOUNT_ID,
      amountCents: 2_400_000,
      originalAmountCents: 2000,
      originalCurrency: 'USD',
      fxRate: 1200,
    })

  it('editing reopens in USD with the original and the STORED rate (not today\'s)', async () => {
    const { user, onSubmit } = setup({ usdRate: 1500, initial: stored() })
    expect(screen.getByLabelText('Monto')).toHaveValue('20')
    expect(screen.getByText('≈ $24.000 al dólar tarjeta $1.200')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      amount: 2_400_000,
      fxRate: 1200,
      originalAmountCents: 2000,
    })
  })

  it('editing the USD amount keeps the stored rate', async () => {
    const { user, onSubmit } = setup({ usdRate: 1500, initial: stored() })
    const input = screen.getByLabelText('Monto')
    await user.clear(input)
    await user.type(input, '10')
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: 1_200_000, fxRate: 1200, originalAmountCents: 1000 })
  })

  it('switching an existing USD movement to pesos clears the original', async () => {
    const { user, onSubmit } = setup({ usdRate: 1500, initial: stored() })
    await user.click(screen.getByRole('button', { name: 'Pesos' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    const values = onSubmit.mock.calls[0]?.[0]
    expect(values.amount).toBe(2000)
    expect(values.originalAmountCents).toBeUndefined()
    expect(values.fxRate).toBeUndefined()
  })
})

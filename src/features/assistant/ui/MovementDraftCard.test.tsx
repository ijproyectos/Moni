import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Account } from '@/features/accounts/domain/account'
import type { DraftMovement } from '@/features/ai/domain/draft'
import type { Category } from '@/features/categories/domain/category'
import { MovementDraftCard } from './MovementDraftCard'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222'
const accounts = [{ id: ACCOUNT_ID, name: 'Efectivo' }] as Account[]
const categories = [{ id: CATEGORY_ID, name: 'Comida' }] as Category[]

const draft: DraftMovement = {
  key: 'draft-0',
  kind: 'expense',
  amount: '18.000',
  note: 'Chino',
  categoryId: CATEGORY_ID,
  accountId: ACCOUNT_ID,
  occurredOn: '2026-10-27',
  confidence: 0.9,
  accountUnmatched: false,
}

function setup(props: Partial<React.ComponentProps<typeof MovementDraftCard>> = {}) {
  const handlers = { onAccept: vi.fn(), onEdit: vi.fn(), onDiscard: vi.fn() }
  render(<MovementDraftCard drafts={[draft]} accounts={accounts} categories={categories} {...handlers} {...props} />)
  return handlers
}

describe('MovementDraftCard', () => {
  it('shows kind, amount, category, account, date and note', () => {
    setup()
    const card = screen.getByRole('region', { name: 'Movimiento entendido' })
    expect(card).toHaveTextContent('Gasto')
    expect(card).toHaveTextContent('$18.000')
    expect(card).toHaveTextContent('Comida · Efectivo · 27 oct 2026')
    expect(card).toHaveTextContent('Chino')
  })

  it('shows an income as "Ingreso"', () => {
    setup({ drafts: [{ ...draft, kind: 'income' }] })
    expect(screen.getByText('Ingreso')).toBeInTheDocument()
  })

  it('calls the three actions', async () => {
    const user = userEvent.setup()
    const h = setup()
    await user.click(screen.getByRole('button', { name: 'Aceptar' }))
    await user.click(screen.getByRole('button', { name: 'Editar' }))
    await user.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(h.onAccept).toHaveBeenCalledTimes(1)
    expect(h.onEdit).toHaveBeenCalledTimes(1)
    expect(h.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('disables "Aceptar" with a hint when a draft needs review', () => {
    setup({ drafts: [{ ...draft, confidence: 0.4 }] })
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeDisabled()
    expect(screen.getByText(/tocá Editar/)).toBeInTheDocument()
  })

  it('disables every action while saving', () => {
    setup({ saving: true })
    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Editar' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Descartar' })).toBeDisabled()
  })

  it.each([
    ['saved', 'Guardado'],
    ['discarded', 'Descartado'],
  ] as const)('a %s card says it in text and has no buttons', (status, text) => {
    setup({ status })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

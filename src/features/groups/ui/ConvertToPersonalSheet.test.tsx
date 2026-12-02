import { render, screen } from '@testing-library/react'
import { makeAccount } from '@/features/accounts/domain/testing'
import { ToastProvider } from '@/shared/ui/Toast'
import type { LedgerExpense } from '../domain/ledger'
import { ConvertToPersonalSheet } from './ConvertToPersonalSheet'

const state = vi.hoisted(() => ({ defaultId: null as string | null }))

vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeAccount({ id: 'gal', name: 'Galicia', kind: 'bank' }),
      makeAccount({ id: 'efe', name: 'Efectivo', kind: 'cash' }),
      makeAccount({ id: 'mp', name: 'Mercado Pago', kind: 'wallet' }),
    ],
  }),
}))
vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: state.defaultId, isLoading: false }),
}))
vi.mock('@/features/categories/api/useCategories', () => ({
  useCategories: () => ({ isLoading: false, isError: false, data: [] }),
  useCategoryTemplates: () => ({ isLoading: false, data: [] }),
}))
vi.mock('../api/useGroups', () => ({
  useConvertSharedToExpense: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const expense: LedgerExpense = {
  id: 'e1',
  source: 'real',
  description: 'Asado',
  amountCents: 30_000_00,
  payers: [],
  shares: [],
  occurredOn: '2026-05-01',
  templateSlug: null,
  methodLabel: 'Efectivo',
}

function setup(paidFrom: string | null) {
  render(
    <ToastProvider>
      <ConvertToPersonalSheet
        expense={expense}
        defaultAccountId={paidFrom}
        onClose={vi.fn()}
        onDone={vi.fn()}
      />
    </ToastProvider>,
  )
}

describe('ConvertToPersonalSheet default account', () => {
  beforeEach(() => {
    state.defaultId = null
  })

  it('starts on the first account without a default', () => {
    setup(null)
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })

  it('starts on the profile default when it is offered', () => {
    state.defaultId = 'mp'
    setup(null)
    expect(screen.getByLabelText('Cuenta')).toHaveValue('mp')
  })

  it('ignores a default that is archived or not offered', () => {
    state.defaultId = 'archived-one'
    setup(null)
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })

  it('the account the expense was paid from wins over the profile default', () => {
    state.defaultId = 'mp'
    setup('efe')
    expect(screen.getByLabelText('Cuenta')).toHaveValue('efe')
  })
})

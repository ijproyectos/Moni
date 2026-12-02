import { render, screen } from '@testing-library/react'
import { makeAccount } from '@/features/accounts/domain/testing'
import { PaymentAccountSheet } from './PaymentAccountSheet'

const state = vi.hoisted(() => ({ defaultId: null as string | null }))

vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    isLoading: false,
    data: [
      makeAccount({ id: 'gal', name: 'Galicia', kind: 'bank' }),
      makeAccount({ id: 'efe', name: 'Efectivo', kind: 'cash' }),
      makeAccount({ id: 'visa', name: 'Visa', kind: 'credit_card' }),
    ],
  }),
}))
vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: state.defaultId, isLoading: false }),
}))

function setup() {
  render(
    <PaymentAccountSheet
      title="Pagar"
      description="Elegí la cuenta"
      confirmLabel="Confirmar"
      onConfirm={vi.fn()}
      onClose={vi.fn()}
    />,
  )
}

describe('PaymentAccountSheet default account', () => {
  beforeEach(() => {
    state.defaultId = null
  })

  it('starts on the first offered account without a default', () => {
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })

  it('starts on the profile default when it is offered', () => {
    state.defaultId = 'efe'
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('efe')
  })

  it.each(['visa', 'archived-one'])('ignores a default that is not offered (%s)', (id) => {
    state.defaultId = id
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })
})

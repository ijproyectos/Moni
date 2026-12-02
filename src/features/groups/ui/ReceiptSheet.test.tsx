import { render, screen } from '@testing-library/react'
import { makeAccount } from '@/features/accounts/domain/testing'
import { ToastProvider } from '@/shared/ui/Toast'
import { ReceiptSheet } from './ReceiptSheet'

const state = vi.hoisted(() => ({ defaultId: null as string | null }))

vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    isLoading: false,
    isError: false,
    data: [
      makeAccount({ id: 'gal', name: 'Galicia', kind: 'bank' }),
      makeAccount({ id: 'efe', name: 'Efectivo', kind: 'cash' }),
    ],
  }),
}))
vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: state.defaultId, isLoading: false }),
}))
vi.mock('../api/useGroups', () => ({
  useRecordSettlementReceipt: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function setup() {
  render(
    <ToastProvider>
      <ReceiptSheet settlementId="s1" onClose={vi.fn()} />
    </ToastProvider>,
  )
}

describe('ReceiptSheet default account', () => {
  beforeEach(() => {
    state.defaultId = null
  })

  it('starts on the first account without a default', () => {
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })

  it('starts on the profile default when it is offered', () => {
    state.defaultId = 'efe'
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('efe')
  })

  it('ignores a default that is archived or not offered', () => {
    state.defaultId = 'archived-one'
    setup()
    expect(screen.getByLabelText('Cuenta')).toHaveValue('gal')
  })
})

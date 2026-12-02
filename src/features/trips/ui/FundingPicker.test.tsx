import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAccount } from '@/features/accounts/domain/testing'
import type { FundingChoice } from '../domain/trip'
import { FundingPicker } from './FundingPicker'

const state = vi.hoisted(() => ({ defaultId: null as string | null }))

vi.mock('@/features/accounts/api/useAccounts', () => ({
  useAccounts: () => ({
    data: [
      makeAccount({ id: 'gal', name: 'Galicia', kind: 'bank' }),
      makeAccount({ id: 'visa', name: 'Visa', kind: 'credit_card' }),
    ],
  }),
}))
vi.mock('@/features/accounts/api/useDefaultAccount', () => ({
  useDefaultAccountId: () => ({ defaultAccountId: state.defaultId, isLoading: false }),
}))
vi.mock('@/features/ahorros/api/useAhorros', () => ({ useAhorros: () => ({ data: [] }) }))

async function pickBalance(value: FundingChoice) {
  const onChange = vi.fn()
  render(<FundingPicker value={value} onChange={onChange} currency="ARS" />)
  await userEvent.click(screen.getByRole('button', { name: 'Mi saldo' }))
  return onChange
}

const fromSavings: FundingChoice = { source: 'savings', accountId: null, ahorroCurrency: 'ARS' }

describe('FundingPicker default account', () => {
  beforeEach(() => {
    state.defaultId = null
  })

  it('switching to my balance picks the first account without a default', async () => {
    const onChange = await pickBalance(fromSavings)
    expect(onChange).toHaveBeenCalledWith({
      source: 'balance',
      accountId: 'gal',
      ahorroCurrency: null,
    })
  })

  it('switching to my balance picks the profile default when it is offered', async () => {
    state.defaultId = 'visa'
    const onChange = await pickBalance(fromSavings)
    expect(onChange).toHaveBeenCalledWith({
      source: 'balance',
      accountId: 'visa',
      ahorroCurrency: null,
    })
  })

  it('ignores a default that is archived or not offered', async () => {
    state.defaultId = 'archived-one'
    const onChange = await pickBalance(fromSavings)
    expect(onChange).toHaveBeenCalledWith({
      source: 'balance',
      accountId: 'gal',
      ahorroCurrency: null,
    })
  })

  it('keeps the account already saved on the choice', async () => {
    state.defaultId = 'visa'
    const onChange = await pickBalance({
      source: 'external',
      accountId: 'gal',
      ahorroCurrency: null,
    })
    expect(onChange).toHaveBeenCalledWith({
      source: 'balance',
      accountId: 'gal',
      ahorroCurrency: null,
    })
  })
})

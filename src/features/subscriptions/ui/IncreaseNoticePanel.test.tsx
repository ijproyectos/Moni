import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IncreaseNoticeBody } from './IncreaseNoticePanel'
import type { ConfirmedIncrease } from '../domain/priceIncreaseNotice'
import type { Subscription, SubscriptionCharge } from '../domain/subscription'

const charge = (id: string, dueOn: string, amountCents: number): SubscriptionCharge => ({
  id, subscriptionId: 's', dueOn, amountCents, originalUsdCents: null, fxRate: null, fxEstimated: false, status: 'posted',
  voidedElsewhere: false, failureReason: null, negativeBalance: false, overLimit: false, balanceAfterCents: null, possibleDuplicate: null,
})
const increase = (nextRenewalOn: string | null): ConfirmedIncrease => ({
  eventKey: 'subinc:s:a:b',
  subscription: { id: 's', name: 'Netflix' } as Subscription,
  before: charge('a', '2026-11-10', 990_000),
  last: charge('b', '2026-12-10', 1_250_000),
  usd: false, fromCents: 990_000, toCents: 1_250_000, percent: 26, nextRenewalOn,
})

describe('IncreaseNoticeBody', () => {
  it('shows both prices, both charges, the verified renewal and both actions', async () => {
    const onKeep = vi.fn()
    const onRemind = vi.fn()
    render(<IncreaseNoticeBody increase={increase('2099-01-10')} reminderOn={null} onKeep={onKeep} onRemind={onRemind} />)
    expect(screen.getByText('Subió una suscripción')).toBeInTheDocument()
    expect(screen.getAllByText(/\$9\.900/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\$12\.500/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Cobro del/)).toHaveLength(2)
    expect(screen.getByText(/Próxima renovación/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mantener' }))
    await userEvent.click(screen.getByRole('button', { name: 'Recordarme antes de renovar' }))
    expect(onKeep).toHaveBeenCalledTimes(1)
    expect(onRemind).toHaveBeenCalledTimes(1)
  })

  it('without a verified renewal date there is no renewal line and no reminder button', () => {
    render(<IncreaseNoticeBody increase={increase(null)} reminderOn={null} onKeep={vi.fn()} onRemind={vi.fn()} />)
    expect(screen.queryByText(/Próxima renovación/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Recordarme antes de renovar' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mantener' })).toBeInTheDocument()
  })
})

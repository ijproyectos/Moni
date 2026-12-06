import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { todayIso } from '@/shared/lib/month'
import { makeTransaction } from '../domain/testing'
import { AddToTripAction } from './AddToTripAction'

const mutateAsync = vi.hoisted(() => vi.fn())
const failing = vi.hoisted(() => ({ on: false }))
const tripsData = vi.hoisted(() => ({ current: [] as unknown[] }))

vi.mock('@/features/trips/api/useTrips', () => ({ useTrips: () => ({ data: tripsData.current }) }))
vi.mock('../api/useTransactions', () => ({ useLinkTransactionToTrip: () => ({
    // A plain function: a vi.fn() that rejects leaves an unhandled derived promise in its result tracking.
    mutateAsync: (v: unknown) => {
      mutateAsync(v)
      return failing.on ? Promise.reject(new Error('boom')) : Promise.resolve()
    },
    isPending: false,
  }) }))

const shift = (days: number) => {
  const d = new Date(`${todayIso()}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const trip = (over: Record<string, unknown>) => ({
  id: 'tr1', name: 'Bariloche', icon: null, startsOn: shift(10), endsOn: shift(15), archivedAt: null, currency: 'ARS', ...over,
})
const BUTTON = { name: 'Agregar a un viaje' }

function setup(over = {}, trips: unknown[] = [trip({})]) {
  tripsData.current = trips
  render(<AddToTripAction transaction={makeTransaction(over)} />)
  return userEvent.setup()
}

beforeEach(() => {
  mutateAsync.mockReset()
  failing.on = false
})

describe('AddToTripAction', () => {
  it('is shown for a plain posted expense when there is an upcoming or ongoing trip', () => {
    setup()
    expect(screen.getByRole('button', BUTTON)).toBeInTheDocument()
  })

  it.each([
    ['no trips', {}, []],
    ['only an ended trip', {}, [trip({ startsOn: shift(-10), endsOn: shift(-5) })]],
    ['only an archived trip', {}, [trip({ archivedAt: '2026-01-01' })]],
    ['an income', { kind: 'income' }, [trip({})]],
    ['already linked', { tripId: 'x' }, [trip({})]],
    ['a group expense', { groupId: 'g1' }, [trip({})]],
    ['a shared expense', { sharedExpenseId: 's1' }, [trip({})]],
    ['an installment', { installmentPlanId: 'p1', installmentNumber: 1, installmentsTotal: 3 }, [trip({})]],
    ['a voided expense', { status: 'voided' }, [trip({})]],
  ])('is hidden with %s', (_name, over, trips) => {
    setup(over, trips)
    expect(screen.queryByRole('button', BUTTON)).not.toBeInTheDocument()
  })

  it('allows a savings-funded expense and links only the picked trip, then disappears', async () => {
    const user = setup({ funding: 'savings', accountId: null })
    await user.click(screen.getByRole('button', BUTTON))
    await user.click(screen.getByRole('button', { name: /Bariloche/ }))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 't1', tripId: 'tr1' })
    expect(screen.queryByRole('button', BUTTON)).not.toBeInTheDocument()
  })

  it('keeps the button when linking fails', async () => {
    failing.on = true
    const user = setup()
    await user.click(screen.getByRole('button', BUTTON))
    await user.click(screen.getByRole('button', { name: /Bariloche/ }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(screen.getByRole('button', BUTTON)).toBeInTheDocument()
  })
})

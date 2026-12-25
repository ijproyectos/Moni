import { render, screen } from '@testing-library/react'
import { HiddenAmountsContext } from '@/shared/ui/hiddenAmountsContext'
import { makeTransaction } from '../domain/testing'
import { MovementDetail } from './MovementDetail'

vi.mock('@/features/mpImport/api/useMpImport', () => ({ useMpImportedIds: () => new Set<string>() }))
vi.mock('./AddToTripAction', () => ({ AddToTripAction: () => null }))

const USD = { amountCents: 2_700_000, originalAmountCents: 2000, originalCurrency: 'USD', fxRate: 1350 }

function setup(over = {}, hidden = false) {
  render(
    <HiddenAmountsContext.Provider value={{ hidden, toggle: () => undefined }}>
      <MovementDetail
        transaction={makeTransaction({ note: 'Netflix', ...over })}
        category={undefined}
        accountName="Banco"
        history={[]}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    </HiddenAmountsContext.Provider>,
  )
}

describe('MovementDetail: original in dollars', () => {
  it('shows US$ and the rate used', () => {
    setup(USD)
    expect(screen.getByText('US$ 20 · dólar tarjeta $1.350')).toBeInTheDocument()
  })

  it('formats cents with a comma', () => {
    setup({ ...USD, originalAmountCents: 2050 })
    expect(screen.getByText('US$ 20,50 · dólar tarjeta $1.350')).toBeInTheDocument()
  })

  it('is masked when amounts are hidden', () => {
    setup(USD, true)
    expect(screen.queryByText(/US\$/)).toBeNull()
  })

  it('shows nothing without an original', () => {
    setup()
    expect(screen.queryByText(/dólar tarjeta/)).toBeNull()
  })
})

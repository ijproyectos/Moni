import { render, screen } from '@testing-library/react'
import { makeTransaction } from '../domain/testing'
import { MovementDetail } from './MovementDetail'

const mpIds = vi.hoisted(() => ({ ids: new Set<string>() }))
vi.mock('@/features/mpImport/api/useMpImport', () => ({ useMpImportedIds: () => mpIds.ids }))
vi.mock('./AddToTripAction', () => ({ AddToTripAction: () => null }))

function setup(over = {}) {
  render(
    <MovementDetail
      transaction={makeTransaction({ note: 'Kiosco', ...over })}
      category={{ id: 'c', name: 'Súper', icon: 'ShoppingCart', color: '#000' } as never}
      accountName="Banco"
      history={[]}
      onClose={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />,
  )
}

describe('MovementDetail: Mercado Pago avatar', () => {
  afterEach(() => { mpIds.ids = new Set() })

  it('shows the Mercado Pago logo for an imported movement and keeps the category row', () => {
    mpIds.ids = new Set(['t1'])
    setup()
    expect(screen.getByRole('img', { name: 'Mercado Pago' })).toBeInTheDocument()
    expect(screen.getAllByText('Súper').length).toBeGreaterThan(0)
  })

  it('keeps the category icon when not imported, and for adjustments', () => {
    setup()
    expect(screen.queryByRole('img', { name: 'Mercado Pago' })).toBeNull()
  })

  it('never replaces the icon of an adjustment', () => {
    mpIds.ids = new Set(['t1'])
    setup({ kind: 'adjustment_in', categoryId: null })
    expect(screen.queryByRole('img', { name: 'Mercado Pago' })).toBeNull()
  })
})

describe('MovementDetail: brand logos', () => {
  afterEach(() => { mpIds.ids = new Set() })

  it('shows the brand logo with the Mercado Pago badge when imported', () => {
    mpIds.ids = new Set(['t1'])
    setup({ note: 'Cabify y Uber' })
    expect(screen.getByRole('img', { name: 'Uber, pagado con Mercado Pago' })).toHaveClass('size-[60px]', 'rounded-full')
    expect(screen.getAllByText('Súper').length).toBeGreaterThan(0)
  })

  it('shows only the brand logo when not imported', () => {
    setup({ note: 'Starbucks' })
    expect(screen.getByRole('img', { name: 'Starbucks' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /Mercado Pago/ })).toBeNull()
  })

  it('never replaces the icon of an adjustment', () => {
    mpIds.ids = new Set(['t1'])
    setup({ kind: 'adjustment_in', categoryId: null, note: 'Uber' })
    expect(screen.queryByRole('img', { name: /Uber/ })).toBeNull()
  })
})

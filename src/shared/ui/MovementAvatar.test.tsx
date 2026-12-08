import { render, screen } from '@testing-library/react'
import { MovementAvatar } from './MovementAvatar'

const fallback = <span data-testid="category-icon" />

describe('MovementAvatar', () => {
  it('shows the brand logo with a Mercado Pago badge when the brand was paid with Mercado Pago', () => {
    render(<MovementAvatar brand="uber" fromMp className="size-9 rounded-[11px]" fallback={fallback} />)
    const avatar = screen.getByRole('img', { name: 'Uber, pagado con Mercado Pago' })
    expect(avatar).toHaveClass('size-9', 'rounded-[11px]')
    expect(screen.getByTestId('mp-badge')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Mercado Pago' })).toBeNull()
    expect(screen.queryByTestId('category-icon')).toBeNull()
    avatar.querySelectorAll('img').forEach((img) => expect(img).toHaveAttribute('alt', ''))
  })

  it('shows only the brand logo when it was not imported', () => {
    render(<MovementAvatar brand="netflix" fromMp={false} className="size-12" fallback={fallback} />)
    expect(screen.getByRole('img', { name: 'Netflix' })).toHaveClass('size-12')
    expect(screen.queryByTestId('mp-badge')).toBeNull()
    expect(screen.queryByTestId('category-icon')).toBeNull()
  })

  it('shows the Mercado Pago logo when imported without a known brand', () => {
    render(<MovementAvatar brand={null} fromMp className="size-12" fallback={fallback} />)
    expect(screen.getByRole('img', { name: 'Mercado Pago' })).toHaveClass('size-12')
    expect(screen.queryByTestId('category-icon')).toBeNull()
  })

  it('falls back to the category icon otherwise', () => {
    render(<MovementAvatar brand={null} fromMp={false} fallback={fallback} />)
    expect(screen.getByTestId('category-icon')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })
})

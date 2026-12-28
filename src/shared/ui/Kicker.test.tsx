import { render, screen } from '@testing-library/react'
import { Kicker } from './Kicker'

describe('Kicker', () => {
  it('uses the muted colour by default', () => {
    render(<Kicker>Saldo</Kicker>)
    expect(screen.getByText('Saldo')).toHaveClass('text-text-muted')
  })

  it('leaves the default colour out when the caller brings its own (labels on dark cards)', () => {
    render(
      <Kicker as="h2" className="font-medium text-[#CBEBD9]">
        Reservado
      </Kicker>,
    )
    const el = screen.getByText('Reservado')
    expect(el).toHaveClass('text-[#CBEBD9]')
    expect(el).not.toHaveClass('text-text-muted')
  })

  it('does not mistake a size class for a colour', () => {
    render(<Kicker className="text-[13px]">Tamaño</Kicker>)
    expect(screen.getByText('Tamaño')).toHaveClass('text-text-muted')
  })
})

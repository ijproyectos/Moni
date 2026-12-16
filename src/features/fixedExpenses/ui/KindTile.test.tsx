import { render, screen } from '@testing-library/react'
import { KindTile } from './KindTile'

describe('KindTile', () => {
  it('shows the provider logo when the name matches a known brand', () => {
    render(<KindTile kindId="internet" name="Fibertel hogar" />)
    expect(screen.getByRole('img', { name: 'Fibertel' })).toBeInTheDocument()
  })

  it('keeps the kind icon when the name matches no brand', () => {
    const { container } = render(<KindTile kindId="luz" name="Luz del depto" />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelector('svg')).toBeInTheDocument()
  })

  it('keeps the kind icon without a name', () => {
    const { container } = render(<KindTile kindId="luz" />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(container.querySelector('svg')).toBeInTheDocument()
  })
})

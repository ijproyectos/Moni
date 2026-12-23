import { render, screen } from '@testing-library/react'
import { AmountInput } from './AmountInput'

describe('AmountInput', () => {
  // index.css raises small fields to 16px on iOS, and would shrink these big ones unless they opt out.
  it.each(['lg', 'md', 'hero'] as const)('the %s field opts out of the iOS minimum-size rule', (scale) => {
    render(<AmountInput aria-label="Monto" scale={scale} />)
    expect(screen.getByLabelText('Monto')).toHaveAttribute('data-keep-size')
  })
})

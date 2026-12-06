import { render, screen } from '@testing-library/react'
import { MpAvatar } from './MpAvatar'

describe('MpAvatar', () => {
  it('is labelled as Mercado Pago and takes its size from className', () => {
    render(<MpAvatar className="size-9 rounded-[11px]" />)
    const avatar = screen.getByRole('img', { name: 'Mercado Pago' })
    expect(avatar).toHaveClass('size-9', 'rounded-[11px]', 'bg-white')
    expect(avatar.querySelector('img')).toHaveAttribute('alt', '')
  })
})

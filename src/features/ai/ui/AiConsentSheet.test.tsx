import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiConsentSheet } from './AiConsentSheet'

function setup() {
  const onAccept = vi.fn()
  const onDecline = vi.fn()
  render(<AiConsentSheet onAccept={onAccept} onDecline={onDecline} />)
  return { onAccept, onDecline, user: userEvent.setup() }
}

describe('AiConsentSheet', () => {
  it('keeps "Acepto y continuar" disabled until the checkbox is ticked', async () => {
    const { onAccept, user } = setup()
    const accept = screen.getByRole('button', { name: 'Acepto y continuar' })
    expect(accept).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    expect(accept).toBeEnabled()
    await user.click(accept)
    expect(onAccept).toHaveBeenCalledOnce()
  })

  it('"Ahora no" declines', async () => {
    const { onAccept, onDecline, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Ahora no' }))
    expect(onDecline).toHaveBeenCalledOnce()
    expect(onAccept).not.toHaveBeenCalled()
  })

  it('links to the privacy policy', () => {
    setup()
    expect(screen.getByRole('link', { name: 'Política de privacidad' })).toHaveAttribute('href', '/legal/privacidad')
  })
})

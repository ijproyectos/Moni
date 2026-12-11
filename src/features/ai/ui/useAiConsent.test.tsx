import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readAiConsent } from '../domain/aiConsent'
import { useAiConsent } from './useAiConsent'

vi.mock('@/features/auth/api/authContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

let result: Promise<boolean> | null = null
function Probe() {
  const consent = useAiConsent()
  return (
    <>
      <button type="button" onClick={() => (result = consent.ensure())}>
        usar
      </button>
      <button type="button" onClick={consent.revoke}>
        retirar
      </button>
      <p>{consent.granted ? 'granted' : 'not granted'}</p>
      {consent.sheet}
    </>
  )
}

describe('useAiConsent', () => {
  beforeEach(() => {
    localStorage.clear()
    result = null
  })

  it('resolves false on "Ahora no" and stores nothing', async () => {
    const user = userEvent.setup()
    render(<Probe />)
    await user.click(screen.getByText('usar'))
    await user.click(screen.getByRole('button', { name: 'Ahora no' }))
    await expect(result).resolves.toBe(false)
    expect(readAiConsent('u1')).toBe(false)
  })

  it('resolves true only after the explicit acceptance, and then stops asking', async () => {
    const user = userEvent.setup()
    render(<Probe />)
    await user.click(screen.getByText('usar'))
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Acepto y continuar' }))
    await expect(result).resolves.toBe(true)
    expect(readAiConsent('u1')).toBe(true)
    expect(screen.getByText('granted')).toBeInTheDocument()
    await user.click(screen.getByText('usar'))
    await act(async () => {})
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await expect(result).resolves.toBe(true)
  })

  it('asks again after revoking', async () => {
    const user = userEvent.setup()
    render(<Probe />)
    await user.click(screen.getByText('usar'))
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Acepto y continuar' }))
    await user.click(screen.getByText('retirar'))
    expect(screen.getByText('not granted')).toBeInTheDocument()
    await user.click(screen.getByText('usar'))
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
  })
})

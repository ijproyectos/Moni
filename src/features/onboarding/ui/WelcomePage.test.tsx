import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { clearSuspendedNotice, markSuspendedNotice } from '@/features/auth/domain/suspendedNotice'
import { WelcomePage } from './WelcomePage'

const signInWithOAuth = vi.fn()

vi.mock('@/shared/lib/supabase', () => ({
  getSupabase: () => ({ auth: { signInWithOAuth } }),
}))

describe('WelcomePage', () => {
  beforeEach(() => {
    signInWithOAuth.mockReset().mockResolvedValue({ data: {}, error: null })
    clearSuspendedNotice()
  })

  it('tells a suspended account why it was refused, until they try again', async () => {
    markSuspendedNotice()
    render(<WelcomePage />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Tu cuenta está suspendida. Escribinos a soporte.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Ya tengo cuenta' }))
    expect(screen.queryByText(/suspendida/)).not.toBeInTheDocument()
  })

  it('introduces Moni with its three benefits', () => {
    render(<WelcomePage />)
    expect(screen.getByRole('heading', { name: 'Hola, soy Moni' })).toBeInTheDocument()
    for (const t of ['Tu disponible del día', '¿Me conviene?', 'Gastos compartidos'])
      expect(screen.getByText(t)).toBeInTheDocument()
  })

  it('has no fake page dots and no swipe hint', () => {
    render(<WelcomePage />)
    expect(screen.queryByText(/deslizar/i)).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByRole('button', { name: 'Empezar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ya tengo cuenta' })).toBeInTheDocument()
  })

  it('has no suspension text on a normal visit', () => {
    render(<WelcomePage />)
    expect(screen.queryByText(/suspendida/)).not.toBeInTheDocument()
  })

  it.each(['Empezar', 'Ya tengo cuenta'])('"%s" starts Google OAuth', async (label) => {
    render(<WelcomePage />)
    await userEvent.click(screen.getByRole('button', { name: label }))
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
  })

  it('unlocks the buttons when the person comes back from the provider page', async () => {
    signInWithOAuth.mockReturnValue(new Promise(() => undefined))
    render(<WelcomePage />)
    await userEvent.click(screen.getByRole('button', { name: 'Empezar' }))
    expect(screen.getByRole('button', { name: 'Empezar' })).toBeDisabled()
    // Browser Back restores the page from the bfcache: the redirect state must not survive it.
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(screen.getByRole('button', { name: 'Empezar' })).toBeEnabled()
  })

  it('shows an error when Google sign-in fails', async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: new Error('boom') })
    render(<WelcomePage />)
    await userEvent.click(screen.getByRole('button', { name: 'Empezar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos conectarte con Google')
  })

  it('"Continuar con Apple" starts Apple OAuth', async () => {
    render(<WelcomePage />)
    await userEvent.click(screen.getByRole('button', { name: /Continuar con Apple/ }))
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'apple',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
  })

  it('shows an error when Apple sign-in fails', async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: new Error('boom') })
    render(<WelcomePage />)
    await userEvent.click(screen.getByRole('button', { name: /Continuar con Apple/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos conectarte con Apple')
  })
})

describe('WelcomePage: holiday season', () => {
  afterEach(() => vi.useRealTimers())
  const pin = (iso: string) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
  }

  it('decorates the header with fireworks and puts a party hat on Moni in season', () => {
    pin('2026-12-28T15:00:00Z')
    render(<WelcomePage />)
    expect(screen.getByTestId('new-year-fireworks')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('party-hat')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('img', { name: 'Moni' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Hola, soy Moni' })).toBeInTheDocument()
  })

  it('stays as always out of season', () => {
    pin('2026-11-30T15:00:00Z')
    render(<WelcomePage />)
    expect(screen.queryByTestId('new-year-fireworks')).toBeNull()
    expect(screen.queryByTestId('party-hat')).toBeNull()
  })
})

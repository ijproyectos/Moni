import { render, screen, within } from '@testing-library/react'
import { resetSplashDecision, SPLASH_SESSION_KEY } from '../domain/coldStart'
import { SplashGate } from './SplashGate'

describe('SplashGate', () => {
  beforeEach(() => {
    resetSplashDecision()
    window.sessionStorage.clear()
    document.body.innerHTML = '<div id="root"></div>'
  })

  it('renders the app and no splash when this session already started', () => {
    window.sessionStorage.setItem(SPLASH_SESSION_KEY, '1')
    render(<SplashGate><p>App real</p></SplashGate>)
    expect(screen.getByText('App real')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Moni' })).toBeNull()
  })

  it('on a cold start renders the app underneath (it loads in the background) with the splash on top, and hides the app from assistive tech', () => {
    const { unmount } = render(<SplashGate><p>App real</p></SplashGate>, { container: document.getElementById('root') as HTMLElement })
    expect(screen.getByText('App real')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Moni' })).toBeInTheDocument()
    expect(document.getElementById('root')).toHaveAttribute('inert')
    unmount()
    expect(document.getElementById('root')).not.toHaveAttribute('inert')
  })

  describe('holiday hat', () => {
    afterEach(() => vi.useRealTimers())
    function coldStart() {
      render(<SplashGate><p>App real</p></SplashGate>, { container: document.getElementById('root') as HTMLElement })
      return screen.getByRole('img', { name: 'Moni' })
    }

    it('the splash cat wears the hat in season', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-24T15:00:00Z'))
      expect(within(coldStart()).getByTestId('holiday-hat')).toBeInTheDocument()
    })

    it('and not out of season', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-03-10T15:00:00Z'))
      expect(within(coldStart()).queryByTestId('holiday-hat')).toBeNull()
    })
  })
})

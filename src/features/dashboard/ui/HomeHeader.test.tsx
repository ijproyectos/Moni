import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { HomeHeader } from './HomeHeader'

vi.mock('@/features/notifications/ui/NotificationCenter', () => ({
  PlusBell: () => <button type="button" aria-label="Notificaciones" />,
}))

/** Pins the clock: the header changes in the holiday season (Dec 1 – Jan 6, Argentina). */
function pinDate(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}

// Out of the holiday season by default, so the regular layout is what these tests describe.
beforeEach(() => pinDate('2026-11-15T15:00:00Z'))
afterEach(() => vi.useRealTimers())

function renderHeader(over: Partial<Parameters<typeof HomeHeader>[0]> = {}) {
  render(
    <MemoryRouter>
      <HomeHeader {...over} />
    </MemoryRouter>,
  )
}

describe('HomeHeader: "Hola, nombre"', () => {
  it('says "Hola, [nombre]" on one line, with no time-of-day greeting', () => {
    renderHeader({ name: 'Iara' })
    expect(screen.getByRole('heading', { level: 1, name: 'Hola, Iara' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('whitespace-nowrap')
    expect(screen.queryByText(/Buen(as|os)? (día|tardes|noches)/)).toBeNull()
    cleanup()
    renderHeader()
    expect(screen.getByRole('heading', { level: 1, name: 'Hola' })).toBeInTheDocument()
  })

  it('has no privacy toggle and no money', () => {
    renderHeader({ name: 'Iara' })
    expect(screen.getByRole('banner')).not.toHaveTextContent(/\$|disponible|Gastos|Ingresos/)
  })

  it('has no avatar and no Plus pill: the profile avatar (with the pill) lives in the bottom bar only', () => {
    renderHeader({ name: 'Iara' })
    expect(screen.queryByRole('button', { name: 'Ver Moni Plus' })).toBeNull()
    expect(screen.queryByAltText('Tu foto de perfil')).toBeNull()
    expect(document.querySelector('[data-plus-pill]')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('HomeHeader: notification bell', () => {
  it('is there for Free and for Moni Plus (the notice center is for everybody)', () => {
    render(<HomeHeader name="Ana" />)
    expect(screen.getByRole('button', { name: 'Notificaciones' })).toBeInTheDocument()
  })
})

describe('HomeHeader: bell position', () => {
  it('is the last (end-side) item of the header, after the greeting, with logical safe-area padding', () => {
    renderHeader({ name: 'Ana' })
    const header = screen.getByRole('banner')
    const bell = screen.getByRole('button', { name: 'Notificaciones' })
    expect(header.lastElementChild).toBe(bell)
    expect(header.firstElementChild).toBe(screen.getByRole('heading', { level: 1 }))
    expect(header).toHaveClass('justify-between', 'pe-[max(env(safe-area-inset-right),18px)]', 'ps-[max(env(safe-area-inset-left),18px)]')
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('min-w-0', 'truncate')
  })
})

describe('HomeHeader: holiday season', () => {
  it('shows "🎄 ¡Felices fiestas!" above the name, keeping the name as the heading and the bell at the end', () => {
    pinDate('2026-12-08T15:00:00Z')
    renderHeader({ name: 'Ana' })
    const header = screen.getByRole('banner')
    const festive = screen.getByText('¡Felices fiestas!', { exact: false })
    expect(festive).toHaveTextContent('🎄 ¡Felices fiestas!')
    expect(festive.querySelector('[aria-hidden="true"]')).toHaveTextContent('🎄')
    const heading = screen.getByRole('heading', { level: 1, name: 'Hola, Ana' })
    expect(festive.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(header.lastElementChild).toBe(screen.getByRole('button', { name: 'Notificaciones' }))
    expect(heading).toHaveClass('truncate')
  })

  it('has no festive line out of season (Jan 7)', () => {
    pinDate('2027-01-07T15:00:00Z')
    renderHeader({ name: 'Ana' })
    expect(screen.queryByText(/Felices fiestas/)).toBeNull()
  })
})

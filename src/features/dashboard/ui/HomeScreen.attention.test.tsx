import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import type { Highlight } from '../domain/todayHighlights'
import type { MonthSummary } from '../domain/monthSummary'
import { HomeScreen } from './HomeScreen'

const state = vi.hoisted(() => ({ highlights: [] as Highlight[] }))

vi.mock('@/features/assistant/ui/MoniAgent', () => ({
  MoniAgent: () => <div data-testid="moni-agent" />,
}))
vi.mock('../api/useTodayHighlights', () => ({ useTodayHighlights: () => state.highlights }))
vi.mock('@/features/notifications/ui/NotificationCenter', () => ({
  PlusBell: () => <button type="button" aria-label="Notificaciones" />,
}))
vi.mock('@/features/transactions/ui/QuickAdd', () => ({
  QuickAdd: () => <section aria-label="Cargar un movimiento" />,
}))

const summary: MonthSummary = {
  incomeCents: 0,
  expenseCents: 0,
  balanceCents: 0,
  availableBalanceCents: 0,
  byCategory: [],
  daily: [],
  recent: [],
}

const card = (urgent: boolean): Highlight => ({
  key: 'card',
  kind: 'card_due',
  title: urgent ? 'Tu tarjeta Visa vence hoy' : 'Tu tarjeta Visa vence mañana',
  subtitle: 'Resumen de tarjeta',
  to: '/cuentas?tab=tarjetas',
  action: 'Ver vencimiento',
  urgent,
})

function renderHome() {
  render(
    <MemoryRouter>
      <HomeScreen summary={summary} balance={{ totalCents: 0, methodCount: 0 }} />
    </MemoryRouter>,
  )
}
const follows = (a: HTMLElement, b: HTMLElement) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('Inicio: where "Necesita tu atención" goes', () => {
  it('due today: above the balance', () => {
    state.highlights = [card(true)]
    renderHome()
    const attention = screen.getByRole('region', { name: /Necesita tu atención/ })
    expect(follows(attention, screen.getByRole('region', { name: 'Disponible en cuentas' }))).toBe(true)
    expect(screen.getAllByRole('region', { name: /Necesita tu atención/ })).toHaveLength(1)
  })

  it('due tomorrow: below the balance and the loading buttons', () => {
    state.highlights = [card(false)]
    renderHome()
    const attention = screen.getByRole('region', { name: /Necesita tu atención/ })
    expect(follows(screen.getByRole('region', { name: 'Disponible en cuentas' }), attention)).toBe(true)
    expect(follows(screen.getByRole('region', { name: 'Cargar un movimiento' }), attention)).toBe(true)
    expect(screen.getAllByRole('region', { name: /Necesita tu atención/ })).toHaveLength(1)
  })

  it('nothing pending: no card at all', () => {
    state.highlights = []
    renderHome()
    expect(screen.queryByRole('region', { name: /Necesita tu atención/ })).toBeNull()
  })
})

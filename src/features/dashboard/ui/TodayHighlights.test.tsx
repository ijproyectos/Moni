import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { maskAmounts } from './maskAmounts'
import type { Highlight } from '../domain/todayHighlights'
import { TodayHighlightsCard } from './TodayHighlights'

const hidden = vi.hoisted(() => ({ value: false }))
vi.mock('@/shared/ui/hiddenAmountsContext', () => ({
  useHiddenAmounts: () => ({ hidden: hidden.value, toggle: vi.fn() }),
}))

const h = (key: string, title = key): Highlight => ({
  key,
  kind: 'payment_due',
  title,
  subtitle: 'Pago próximo',
  to: `/to/${key}`,
  urgent: false,
})
const show = (list: Highlight[], placement?: 'top' | 'below') =>
  render(
    <MemoryRouter>
      <TodayHighlightsCard highlights={list} placement={placement} />
    </MemoryRouter>,
  )

describe('TodayHighlightsCard', () => {
  beforeEach(() => {
    hidden.value = false
  })

  it('renders nothing without alerts', () => {
    const { container } = show([])
    expect(container).toBeEmptyDOMElement()
  })

  it('one alert: count, text and a link to its target', () => {
    show([h('a', 'Netflix: se cobra $5.000 el 18/12.')])
    expect(screen.getByRole('heading', { name: 'Necesita tu atención' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Netflix/ })).toHaveAttribute('href', '/to/a')
  })

  it('each alert is its own link to the section it is about', () => {
    show([h('a'), h('b')])
    expect(screen.getByRole('heading', { name: 'Necesita tu atención' })).toBeInTheDocument()
    for (const key of ['a', 'b']) {
      expect(screen.getByRole('link', { name: new RegExp(`:\\s*${key}$`) })).toHaveAttribute('href', `/to/${key}`)
    }
    expect(screen.queryByRole('button', { name: /más/ })).toBeNull()
  })

  it('more than two: shows two lines and "+N" expands the rest in place, each row going to its own record', async () => {
    const user = userEvent.setup()
    show([h('a'), h('b'), h('c'), h('d'), h('e')])
    expect(screen.queryByRole('link', { name: /:\s*c$/ })).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Ver 3 avisos más' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      expect(screen.getByRole('link', { name: new RegExp(`:\\s*${key}$`) })).toHaveAttribute('href', `/to/${key}`)
    }
    expect(screen.queryByRole('link', { name: /avisos/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ver menos avisos' }))
    expect(screen.queryByRole('link', { name: /:\s*c$/ })).toBeNull()
  })

  it('masks amounts when they are hidden', () => {
    hidden.value = true
    show([h('a', 'Netflix: se cobra $5.000 el 18/12.')])
    expect(screen.queryByText(/5\.000/)).toBeNull()
    expect(maskAmounts('de US$ 12,50 a $1.350')).toBe('de •••• a ••••')
  })

  it('shows the reason and the action in plain words, linking to the record', () => {
    show([{ ...h('a', 'Tu tarjeta Visa vence mañana'), action: 'Ver vencimiento' }])
    const link = screen.getByRole('link', { name: /Tu tarjeta Visa vence mañana/ })
    expect(link).toHaveTextContent('Ver vencimiento')
    expect(screen.getByText('Ver vencimiento')).toHaveClass('shrink-0')
  })

  it('priority dot: amber for urgent or due soon, green otherwise, with text for assistive tech', () => {
    show([{ ...h('u', 'Vence hoy'), urgent: true }, { ...h('g'), kind: 'group' }])
    const dots = screen.getAllByTestId('priority-dot')
    expect(dots.map((d) => d.getAttribute('data-priority'))).toEqual(['high', 'normal'])
    expect(screen.getByRole('link', { name: /Prioridad alta/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Para revisar/ })).toBeInTheDocument()
  })

  it('debt rows carry the amount in the title and the group as muted subtitle, masked when hidden', () => {
    const debt: Highlight = { ...h('d', 'Te deben $18.000'), kind: 'debt_owed', subtitle: 'Depto', action: 'Ver reparto' }
    const { unmount } = show([debt])
    expect(screen.getByText('Te deben $18.000')).toBeInTheDocument()
    expect(screen.getByText('Depto')).toHaveClass('truncate')
    unmount()
    hidden.value = true
    show([debt])
    expect(screen.queryByText(/18\.000/)).toBeNull()
  })

  it('shows the header with the mascot and "+N" only when there are more rows than visible', () => {
    show([h('a'), h('b')])
    expect(screen.getByRole('heading', { name: 'Necesita tu atención' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /más/ })).toBeNull()
  })

  it('goes above the balance only when something is urgent, below otherwise', () => {
    const urgent = { ...h('u'), urgent: true }
    expect(show([urgent], 'top').container).not.toBeEmptyDOMElement()
    expect(show([urgent], 'below').container).toBeEmptyDOMElement()
    expect(show([h('a')], 'top').container).toBeEmptyDOMElement()
    expect(show([h('a')], 'below').container).not.toBeEmptyDOMElement()
  })

  it('renders nothing in either placement without items', () => {
    expect(show([], 'top').container).toBeEmptyDOMElement()
    expect(show([], 'below').container).toBeEmptyDOMElement()
  })
})

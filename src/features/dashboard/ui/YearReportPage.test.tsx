import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import type { MonthSummary } from '../domain/monthSummary'
import { YearReportPage } from './YearReportPage'

const state = vi.hoisted(() => ({ byMonth: {} as Record<string, number>, saved: 0 }))

vi.mock('../api/useMonthSummary', () => ({
  useMonthSummaries: (months: string[]) =>
    months.map((m) => ({
      isLoading: false,
      data: {
        incomeCents: 0,
        expenseCents: state.byMonth[m] ?? 0,
        savingsOutCents: m === months[0] ? state.saved : 0,
        balanceCents: 0,
        availableBalanceCents: 0,
        byCategory: [],
        daily: [],
        recent: [],
      } satisfies MonthSummary,
    })),
}))
vi.mock('@/features/assistant/ui/AssistantEntryLink', () => ({ AssistantEntryLink: () => null }))

function setup(today: string, byMonth: Record<string, number>, saved = 0) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${today}T15:00:00-03:00`))
  state.byMonth = byMonth
  state.saved = saved
  render(
    <MemoryRouter>
      <YearReportPage />
    </MemoryRouter>,
  )
}

describe('YearReportPage (Tu año)', () => {
  afterEach(() => vi.useRealTimers())

  it('new user: no average and no comparison, nothing invented', () => {
    setup('2026-11-15', {})
    expect(screen.getByText(/Todavía no hay un mes cerrado/)).toBeInTheDocument()
    expect(screen.queryByText(/Sugerido/)).toBeNull()
    expect(screen.queryByText(/%/)).toBeNull()
  })

  it('only the month in progress (January): total yes, average and comparison no', () => {
    setup('2026-01-20', { '2026-01-01': 400_000 })
    expect(screen.getByText(/Todavía no hay un mes cerrado/)).toBeInTheDocument()
    expect(screen.queryByText(/Sugerido/)).toBeNull()
  })

  it('one closed month: shows it as the average but does not compare', () => {
    setup('2026-02-10', { '2026-01-01': 1_000_000, '2026-02-01': 50_000 })
    expect(screen.getByText(/En promedio, \$10\.000 por mes \(1 mes cerrado\)/)).toBeInTheDocument()
    expect(screen.queryByText(/Sugerido/)).toBeNull()
    expect(screen.queryByText(/vs tu promedio/)).toBeNull()
  })

  it('two or more closed months: compares them, leaving out the month in progress', () => {
    setup('2026-04-10', { '2026-01-01': 1_000_000, '2026-02-01': 3_000_000, '2026-03-01': 2_000_000, '2026-04-01': 9_000_000 })
    expect(screen.getByText(/\$20\.000 por mes \(3 meses cerrados\)/)).toBeInTheDocument()
    expect(screen.getByText(/febrero fue tu mes más gastador, un 50% más que tu promedio/)).toBeInTheDocument()
    expect(screen.getByText(/El más liviano fue enero/)).toBeInTheDocument()
  })

  it('ties name every tied month; all-equal months are not compared', () => {
    setup('2026-04-10', { '2026-01-01': 500_000, '2026-02-01': 900_000, '2026-03-01': 900_000 })
    expect(screen.getByText(/febrero y marzo fueron tus meses más gastadores/)).toBeInTheDocument()
  })

  it('shows what was saved apart, never inside the spending', () => {
    setup('2026-03-10', { '2026-01-01': 100_000, '2026-02-01': 200_000 }, 75_000)
    expect(screen.getByText(/Ahorrado en 2026: \$750/)).toBeInTheDocument()
  })
})

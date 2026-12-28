import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { MonthSummary } from '../domain/monthSummary'
import { MonthReportPage } from './MonthReportPage'

const asked = vi.hoisted(() => ({ months: [] as string[][] }))

const slice = (id: string, name: string, amountCents: number, percent: number) => ({
  categoryId: id,
  name,
  color: '#2f9e8f',
  icon: 'Users',
  amountCents,
  percent,
})

function summaryFor(month: string): MonthSummary {
  const nov = month === '2026-11-01'
  return {
    incomeCents: nov ? 1_000_000_00 : 800_000_00,
    expenseCents: nov ? 900_000_00 : 700_000_00,
    balanceCents: 0,
    availableBalanceCents: 0,
    byCategory: [
      slice('a', 'Súper', nov ? 450_000_00 : 300_000_00, 50),
      slice('b', 'Salidas', nov ? 450_000_00 : 400_000_00, 50),
    ],
    savingsOutCents: nov ? 120_000_00 : 0,
    daily: [],
    recent: [],
  }
}

vi.mock('../api/useMonthSummary', () => ({
  useMonthSummaries: (months: string[]) => {
    asked.months.push(months)
    return months.map((m) => ({ isLoading: false, isError: false, data: summaryFor(m) }))
  },
}))
vi.mock('@/features/assistant/ui/AssistantEntryLink', () => ({
  AssistantEntryLink: () => <a href="/informes/asistente">Asistente</a>,
}))

function setup() {
  render(
    <MemoryRouter>
      <MonthReportPage />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

describe('MonthReportPage (Informes)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T15:00:00-03:00'))
    asked.months = []
  })
  afterEach(() => vi.useRealTimers())

  it('starts on the current month with Mes / 6 meses / Año', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Informes' })).toBeInTheDocument()
    expect(screen.getAllByText('Noviembre 2026').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Mes' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '6 meses' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Año' })).toBeInTheDocument()
  })

  it('shows the month total and the amount per category with real shares', () => {
    setup()
    const card = screen.getByRole('region', { name: 'Por categoría' })
    expect(within(card).getByText('$900.000')).toBeInTheDocument()
    const list = within(card).getByRole('list', { name: 'Gasto por categoría' })
    expect(within(list).getByText('Súper')).toBeInTheDocument()
    expect(within(list).getAllByText('$450.000')).toHaveLength(2)
    expect(within(list).getAllByText('50%')).toHaveLength(2)
    expect(card.querySelector('svg')).toBeNull()
  })

  it('shows what was saved apart ("Ahorrado este mes"), never inside the spending phrase', () => {
    setup()
    const saved = screen.getByRole('region', { name: 'Ahorrado' })
    expect(within(saved).getByText('Ahorrado este mes')).toBeInTheDocument()
    expect(within(saved).getByText('$120.000')).toBeInTheDocument()
    expect(screen.queryByText(/sobre todo en Ahorro/)).toBeNull()
    expect(screen.queryByText('Ahorro')).toBeNull()
  })

  it('no longer shows the savings card and points to Salud financiera instead', () => {
    setup()
    expect(screen.queryByRole('region', { name: 'Ahorro' })).toBeNull()
    expect(screen.queryByText(/meta 15%/)).toBeNull()
    expect(screen.getByRole('link', { name: /Mirá tu salud financiera/ })).toHaveAttribute(
      'href',
      '/salud',
    )
  })

  it('reads out the month in plain words: amount, top category and change vs last month', () => {
    setup()
    expect(
      screen.getByText(
        'Gastaste $900.000 este mes, sobre todo en Súper, un 29% más que el mes pasado.',
      ),
    ).toBeInTheDocument()
  })

  it('6 meses adds the months up and asks for six summaries', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: '6 meses' }))
    expect(screen.getByText('Últimos 6 meses')).toBeInTheDocument()
    expect(asked.months.at(-1)).toHaveLength(6)
    const card = screen.getByRole('region', { name: 'Por categoría' })
    // 6 months x the same summary shape: 900k (Nov) + 5 x 700k
    expect(card).toHaveTextContent('$4.400.000')
  })

  it('Año covers January to the current month', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Año' }))
    expect(asked.months.at(-1)).toHaveLength(11)
    expect(screen.getByText('Año 2026')).toBeInTheDocument()
  })

  it('keeps the way to the year report and the assistant', () => {
    setup()
    expect(screen.getByRole('link', { name: 'Tu año' })).toHaveAttribute('href', '/tu-anio')
    expect(screen.getByRole('link', { name: /Asistente/ })).toBeInTheDocument()
  })

  it('shows a trend chip per category vs last month and the month result', () => {
    setup()
    // Súper 450k vs 300k = +50%; Salidas 450k vs 400k = +13%
    expect(screen.getByLabelText('50% más que el mes pasado')).toHaveTextContent('↑ 50%')
    expect(screen.getByLabelText('13% más que el mes pasado')).toBeInTheDocument()
    expect(screen.getByText(/Te sobraron/)).toHaveTextContent('Te sobraron $100.000 este mes')
  })
})

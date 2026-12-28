import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import type { FinancialHealth } from '../api/useFinancialHealth'
import type { HealthInsights } from '../api/useHealthInsights'
import { computeHealthScore, healthSeries, suggestImprovement, type HealthMonthInput } from '../domain/healthScore'
import { HealthPage } from './HealthPage'

const state = vi.hoisted(() => ({
  health: null as unknown,
  insights: null as unknown,
  openNew: vi.fn(),
  savings: null as unknown,
}))
vi.mock('../api/useFinancialHealth', () => ({ useFinancialHealth: () => state.health }))
vi.mock('../api/useRecordedSavings', () => ({ useRecordedSavings: () => ({ savings: state.savings }) }))
vi.mock('../api/useHealthInsights', () => ({ useHealthInsights: () => state.insights }))
vi.mock('@/features/transactions/ui/movementSheetContext', () => ({
  useMovementSheet: () => ({ openNew: state.openNew, openEdit: vi.fn() }),
}))

const input: HealthMonthInput = {
  month: '2026-11-01',
  incomeCents: 1_000_000_00,
  expenseCents: 910_000_00,
  installmentsCents: null,
  fixedCents: 370_000_00,
  budgetCompliance: 0.9,
}

function build(over: Partial<FinancialHealth> = {}): FinancialHealth {
  const months = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01']
  const series = healthSeries(months.map((m) => ({ ...input, month: m })))
  return {
    isLoading: false,
    current: input,
    score: computeHealthScore(input),
    series,
    delta: 4,
    suggestion: suggestImprovement(input),
    ...over,
  }
}

function buildInsights(over: Partial<HealthInsights> = {}): HealthInsights {
  return {
    isLoading: false,
    payday: {
      kind: 'ok',
      reaches: false,
      severity: 'watch',
      nextPaydayOn: '2026-11-25',
      daysLeft: 10,
      monthsObserved: 3,
      byObligations: false,
      breakdown: {
        balanceCents: 150_000_00,
        duesCents: 60_000_00,
        duesCount: 2,
        topDues: [
          { name: 'Alquiler', dueOn: '2026-11-16', amountCents: 50_000_00 },
          { name: 'Streaming', dueOn: '2026-11-20', amountCents: 10_000_00 },
        ],
        notCountedCount: 1,
        availableCents: 90_000_00,
      },
      dailyBudgetCents: 8_181_81,
      dailyPaceCents: 10_000_00,
      shortfallCents: 20_000_00,
      cushionCents: 0,
    },
    smallExpenses: { totalCents: 15_000_00, count: 7, topLabels: ['Café', 'Kiosco', 'Subte'] },
    installments: { remainingCents: 350_000_00, plans: 2, endsInMonth: '2027-06-01' },
    ...over,
  }
}

function setup() {
  render(
    <MemoryRouter>
      <HealthPage />
    </MemoryRouter>,
  )
}

describe('HealthPage', () => {
  beforeEach(() => {
    state.insights = buildInsights()
    state.savings = { arsNetCents: null, hasUsd: false }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-15T15:00:00-03:00'))
  })
  afterEach(() => vi.useRealTimers())

  it('shows the real score, delta, six months and five factors with a dash for missing data', () => {
    state.health = build()
    setup()
    const score = screen.getByRole('region', { name: 'Puntaje' })
    expect(score).toHaveTextContent('de 100')
    expect(score).toHaveTextContent('+4 puntos vs octubre')
    expect(screen.getByRole('img', { name: /Evolución de los últimos 6 meses/ })).toBeInTheDocument()
    const factors = screen.getByRole('list', { name: 'Factores' })
    expect(factors.querySelectorAll('li')).toHaveLength(5)
    expect(factors).toHaveTextContent('Margen del mes · meta 15%')
    expect(factors).toHaveTextContent('Te sobró 9% de tus ingresos')
    expect(factors).not.toHaveTextContent(/ahorrado/i)
    expect(factors).toHaveTextContent('Cuotas sobre ingresos · sano ≤20%—')
    expect(factors).toHaveTextContent('Fijos sobre ingresos · sano ≤35%37%Ajustado')
    expect(factors).toHaveTextContent('Colchón de ahorro · meta 3 meses—')
  })

  it('shows the cushion in months of expenses with its tone, and the lever', () => {
    const withCushion = { ...input, cushionMonths: 1.4 }
    state.health = build({
      current: withCushion,
      score: computeHealthScore(withCushion),
      suggestion: null,
    })
    setup()
    const factors = screen.getByRole('list', { name: 'Factores' })
    expect(factors).toHaveTextContent('Colchón de ahorro · meta 3 meses1,4 meses de gastosBajo')
    expect(screen.getByRole('img', { name: /Colchón de ahorro: 1,4 meses de gastos, meta 3 meses/ })).toBeInTheDocument()
    expect(screen.getByText(/Armá tu colchón hasta 3 meses de gastos \(hoy 1,4 meses\)/)).toBeInTheDocument()
  })

  describe('back button', () => {
    function setupAt(entries: string[]) {
      render(
        <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
          <Routes>
            <Route path="/salud" element={<HealthPage />} />
            <Route path="/mas" element={<p>pantalla Explorar</p>} />
            <Route path="/perfil" element={<p>pantalla Perfil</p>} />
          </Routes>
        </MemoryRouter>,
      )
    }

    it('goes back to the screen the person came from, not always to Perfil', async () => {
      state.health = build()
      setupAt(['/perfil', '/salud'])
      await userEvent.click(screen.getByRole('button', { name: 'Volver' }))
      expect(screen.getByText('pantalla Perfil')).toBeInTheDocument()
    })

    it('opened directly by URL, it goes to Explorar', async () => {
      state.health = build()
      setupAt(['/salud'])
      await userEvent.click(screen.getByRole('button', { name: 'Volver' }))
      expect(screen.getByText('pantalla Explorar')).toBeInTheDocument()
    })
  })

  it('hides the delta when the previous month cannot be scored', () => {
    state.health = build({ delta: null })
    setup()
    expect(screen.queryByText(/vs octubre/)).toBeNull()
  })

  it('suggests setting money aside from the real numbers', () => {
    state.health = build()
    setup()
    const tip = screen.getByRole('region', { name: 'Sugerencia' })
    expect(tip).toHaveTextContent('Separá $30.000 el día que cobrás')
    expect(tip).toHaveTextContent('Tu margen del mes pasa de 9% a 12% de tus ingresos')
  })

  it('projects the current pace to 6 and 12 months, no interest', () => {
    state.health = build()
    setup()
    expect(
      screen.getByText(
        (_, el) => el?.textContent === 'Si seguís así, en 6 meses te sobrarían unos $540.000, y en un año unos $1.080.000.',
      ),
    ).toBeInTheDocument()
  })

  it('is honest about the projection when spending matches or exceeds income', () => {
    // Same as the income: nothing left over to project.
    state.health = build({ current: { ...input, expenseCents: 1_000_000_00 } })
    setup()
    expect(
      screen.getByText('Al ritmo actual no te sobra nada a fin de mes — mirá la sugerencia de arriba para cambiar eso.'),
    ).toBeInTheDocument()
  })

  it('is honest without income and leads to loading one', async () => {
    state.health = build({ score: { kind: 'sin-datos' }, suggestion: null, delta: null })
    setup()
    expect(screen.queryByText('de 100')).toBeNull()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(
      screen.getByRole('button', { name: 'Cargar un ingreso' }),
    )
    expect(state.openNew).toHaveBeenCalledWith('income')
  })

  it('answers whether the pace reaches the next payday', () => {
    state.health = build()
    setup()
    const card = screen.getByRole('region', { name: 'Próximo cobro' })
    expect(card).toHaveTextContent('¿Llegás al próximo cobro?')
    expect(card).toHaveTextContent('Al ritmo que venís no llegás: te faltarían $20.000')
    expect(card).toHaveTextContent('Faltan 10 días para el 25 nov')
  })

  it('shows the work: balance, what is due before payday, and what is really left', () => {
    state.health = build()
    setup()
    const card = screen.getByRole('region', { name: 'Próximo cobro' })
    expect(card).toHaveTextContent('Tenés en tus cuentas$150.000')
    expect(card).toHaveTextContent('Vencimientos antes del cobro (2 pagos)−$60.000')
    expect(card).toHaveTextContent('Te queda realmente$90.000')
    const list = within(card).getByRole('list', { name: 'Vencimientos antes del cobro' })
    expect(list).toHaveTextContent('Alquiler · 16 nov')
    expect(list).toHaveTextContent('Streaming · 20 nov')
    expect(card).toHaveTextContent('No sumamos 1 pago con tarjeta')
  })

  it('says the obligations alone do not fit when they exceed the balance', () => {
    state.insights = buildInsights({
      payday: {
        kind: 'ok',
        reaches: false,
        severity: 'risk',
        nextPaydayOn: '2026-11-25',
        daysLeft: 10,
        monthsObserved: 3,
        byObligations: true,
        breakdown: { balanceCents: 30_000_00, duesCents: 50_000_00, duesCount: 1, topDues: [], notCountedCount: 0, availableCents: -20_000_00 },
        dailyBudgetCents: 0,
        dailyPaceCents: 500_00,
        shortfallCents: 20_000_00,
        cushionCents: 0,
      },
    })
    state.health = build()
    setup()
    const card = screen.getByRole('region', { name: 'Próximo cobro' })
    expect(card).toHaveTextContent('Con lo que vence antes de cobrar no llegás: te faltarían $20.000')
    expect(card).not.toHaveTextContent('No sumamos')
  })

  it('shows what moves the score with real points and peso changes', () => {
    state.health = build()
    setup()
    const card = screen.getByRole('region', { name: 'Qué mueve tu puntaje' })
    expect(card).toHaveTextContent('Dejar $60.000 más de margen por mes: +')
    expect(card.querySelectorAll('li').length).toBeGreaterThan(0)
  })

  it('shows a positive message when every factor is in goal', () => {
    state.health = build({ current: { ...input, expenseCents: 800_000_00, fixedCents: 300_000_00, budgetCompliance: 0.9 } })
    setup()
    expect(screen.getByRole('region', { name: 'Qué mueve tu puntaje' })).toHaveTextContent('en meta')
  })

  it('summarizes the small expenses and the installments', () => {
    state.health = build()
    setup()
    const ants = screen.getByRole('region', { name: 'Gastos hormiga' })
    expect(ants).toHaveTextContent('$15.000 en 7 compras chicas')
    expect(ants).toHaveTextContent('Café, Kiosco, Subte')
    const cuotas = screen.getByRole('region', { name: 'Cuotas' })
    expect(cuotas).toHaveTextContent('$350.000')
    expect(cuotas).toHaveTextContent('junio 2027')
  })

  it('hides Cuotas when there are none and explains when there are no small expenses', () => {
    state.insights = buildInsights({ installments: null, smallExpenses: null })
    state.health = build()
    setup()
    expect(screen.queryByRole('region', { name: 'Cuotas' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Gastos hormiga' })).toHaveTextContent('todavía no detectamos')
  })

  it('explains what is missing for the payday when there is no income and lets the person load one', async () => {
    state.insights = buildInsights({ payday: { kind: 'sin-ingresos' } })
    state.health = build({ score: { kind: 'sin-datos' }, suggestion: null, delta: null, current: null })
    setup()
    const card = screen.getByRole('region', { name: 'Próximo cobro' })
    expect(card).toHaveTextContent('Todavía no sabemos cuándo cobrás')
    expect(screen.queryByRole('region', { name: 'Qué mueve tu puntaje' })).toBeNull()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(
      within(card).getByRole('button', { name: 'Cargar un ingreso' }),
    )
    expect(state.openNew).toHaveBeenCalledWith('income')
  })

  it('asks for accounts when the balance is unknown', () => {
    state.insights = buildInsights({ payday: { kind: 'sin-saldo', nextPaydayOn: '2026-11-25', daysLeft: 10, monthsObserved: 3 } })
    state.health = build()
    setup()
    expect(screen.getByRole('link', { name: 'Cargar mis cuentas' })).toHaveAttribute('href', '/cuentas')
  })

  describe('recorded savings line', () => {
    it('says so and links to Ahorros y metas when nothing is recorded this month', () => {
      state.health = build()
      setup()
      const card = screen.getByRole('region', { name: 'Ahorro registrado' })
      expect(card).toHaveTextContent('Todavía no registraste ahorros este mes')
      expect(within(card).getByRole('link', { name: 'Ir a Ahorros y metas' })).toHaveAttribute('href', '/ahorros-y-metas')
    })

    it('shows the recorded pesos of the month', () => {
      state.health = build()
      state.savings = { arsNetCents: 45_000_00, hasUsd: false }
      setup()
      expect(screen.getByRole('region', { name: 'Ahorro registrado' })).toHaveTextContent('Ahorro registrado este mes: $45.000')
    })

    it('mentions dollar savings without a peso value', () => {
      state.health = build()
      state.savings = { arsNetCents: null, hasUsd: true }
      setup()
      const card = screen.getByRole('region', { name: 'Ahorro registrado' })
      expect(card).toHaveTextContent('Todavía no registraste ahorros en pesos este mes')
      expect(card).toHaveTextContent('Además tenés ahorros en dólares')
    })

    it('is not drawn while the savings are not loaded', () => {
      state.health = build()
      state.savings = null
      setup()
      expect(screen.queryByRole('region', { name: 'Ahorro registrado' })).toBeNull()
    })
  })
})

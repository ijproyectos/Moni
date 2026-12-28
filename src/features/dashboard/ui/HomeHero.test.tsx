import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import userEvent from '@testing-library/user-event'
import { HiddenAmountsProvider } from '@/shared/ui/HiddenAmountsProvider'
import type { Account } from '@/features/accounts/domain/account'
import { balanceBreakdown, breakdownShares, distributionLabel, type HomeBalance } from '../domain/homeBalance'
import { HomeHero } from './HomeHero'

function setup(balance: HomeBalance) {
  render(
    <MemoryRouter>
      <HiddenAmountsProvider>
        <HomeHero balance={balance} />
      </HiddenAmountsProvider>
    </MemoryRouter>,
  )
  return screen.getByRole('region', { name: 'Disponible en cuentas' })
}

describe('HomeHero', () => {
  it('is compact: the real total, no distribution bar and no "medios · % en banco" line', () => {
    const hero = setup({ totalCents: 635_000_00, methodCount: 2, top: { name: 'Galicia', percent: 97 } })
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('$635.000')
    expect(screen.queryByText(/medios|está en Galicia/)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText(/Deudas pendientes/)).toBeNull()
    expect(hero).toHaveTextContent('Te queda')
  })

  it('the total opens Cuentas', () => {
    setup({ totalCents: 635_000_00, methodCount: 2, top: { name: 'Galicia', percent: 97 } })
    expect(screen.getByRole('link', { name: 'Ver mis cuentas y saldos' })).toHaveAttribute('href', '/cuentas')
  })

  it('says only the count when there is no money to split, and "medio" in singular', () => {
    expect(distributionLabel({ totalCents: 0, methodCount: 1, top: null })).toBe('1 medio')
    expect(distributionLabel({ totalCents: 5, methodCount: 3 })).toBe('3 medios')
  })

  it('the total stays on one line and its size follows the width and the length of the amount', () => {
    const { unmount } = render(
      <MemoryRouter>
        <HiddenAmountsProvider>
          <HomeHero balance={{ totalCents: 5_550_553_00, methodCount: 5 }} />
        </HiddenAmountsProvider>
      </MemoryRouter>,
    )
    const long = screen.getByTestId('hero-figure')
    expect(long).toHaveClass('whitespace-nowrap')
    const longWidth = Number(/, ([\d.]+)cqw/.exec(long.style.fontSize)?.[1])
    unmount()
    setup({ totalCents: 550_553_00, methodCount: 5 })
    const shortWidth = Number(/, ([\d.]+)cqw/.exec(screen.getByTestId('hero-figure').style.fontSize)?.[1])
    expect(longWidth).toBeLessThan(shortWidth)
  })

  it('the eye hides the amounts and turns into "Mostrar montos"', async () => {
    const hero = setup({ totalCents: 635_000_00, methodCount: 2 })
    await userEvent.click(within(hero).getByRole('button', { name: 'Ocultar montos' }))
    expect(within(hero).getByRole('button', { name: 'Mostrar montos' })).toBeInTheDocument()
    expect(screen.getByTestId('hero-figure')).not.toHaveTextContent('635')
  })
})

describe('HomeHero: month band', () => {
  beforeEach(() => localStorage.clear())
  it('shows "Gastaste en <mes>" with the amount in a band that opens the month report', () => {
    render(
      <MemoryRouter>
        <HiddenAmountsProvider>
          <HomeHero balance={{ totalCents: 100_000_00, methodCount: 1 }} monthExpenseCents={912_588_50} month="2026-12-01" />
        </HiddenAmountsProvider>
      </MemoryRouter>,
    )
    const band = screen.getByRole('link', { name: 'Ver detalle de los gastos de diciembre' })
    expect(band).toHaveAttribute('href', '/este-mes')
    expect(band).toHaveTextContent('Gastaste en diciembre')
    expect(band).toHaveTextContent('$912.588,50')
  })

  it('has no band without the month spending', () => {
    setup({ totalCents: 100_000_00, methodCount: 1 })
    expect(screen.queryByText(/Gastaste en/)).toBeNull()
  })
})

describe('HomeHero: balance breakdown', () => {
  beforeEach(() => localStorage.clear())
  const withDebt: HomeBalance = {
    totalCents: 100_000_00,
    methodCount: 3,
    top: { name: 'Galicia', percent: 100 },
    availableCents: 100_000_00,
    cardDebtCents: 25_000_00,
  }

  it('keeps one small Deudas pendientes line (debt with a minus), no bar', () => {
    setup(withDebt)
    expect(screen.getByText(/Deudas pendientes/)).toHaveTextContent('−$25.000')
    expect(screen.queryByText(/medios/)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('$100.000')
  })

  it('has no debts line without debt', () => {
    setup({ ...withDebt, cardDebtCents: 0 })
    expect(screen.queryByText(/Deudas pendientes/)).toBeNull()
  })

  it('masks the debts line when amounts are hidden', async () => {
    const hero = setup(withDebt)
    await userEvent.click(within(hero).getByRole('button', { name: 'Ocultar montos' }))
    expect(hero).not.toHaveTextContent('25.000')
    expect(hero).toHaveTextContent('Deudas pendientes ••••')
  })
})

describe('HomeHero: pending debts and the calculation sheet', () => {
  beforeEach(() => localStorage.clear())
  const lines = {
    accountLines: [
      { id: 'a1', name: 'Galicia', cents: 120_000_00 },
      { id: 'a2', name: 'Mercado Pago', cents: -20_000_00 },
    ],
    cardLines: [{ id: 'c1', name: 'Visa', cents: 25_000_00 }],
  }
  const balance: HomeBalance = {
    totalCents: 100_000_00,
    methodCount: 3,
    availableCents: 100_000_00,
    cardDebtCents: 25_000_00,
    groupDebtCents: 5_000_00,
    ...lines,
  }

  it('adds what you owe in groups to Deudas pendientes, apart from the available figure', () => {
    setup(balance)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('$100.000')
    expect(screen.getByText(/Deudas pendientes/)).toHaveTextContent('−$30.000')
  })

  it('"Ver cálculo" lists the accounts (negative ones named) and the debts, and closes', async () => {
    setup(balance)
    await userEvent.click(screen.getByRole('button', { name: 'Ver cálculo' }))
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).getByText('Galicia')).toBeInTheDocument()
    const negative = within(sheet).getByText('Mercado Pago').closest('li') as HTMLElement
    expect(negative).toHaveTextContent('En negativo')
    expect(negative).toHaveTextContent('-$20.000')
    expect(within(sheet).getByText('Tarjeta Visa').closest('li')).toHaveTextContent('−$25.000')
    expect(within(sheet).getByText('Lo que debés en grupos').closest('li')).toHaveTextContent('−$5.000')
    expect(within(sheet).getByText('Total de deudas pendientes').closest('li')).toHaveTextContent('−$30.000')
    await userEvent.click(within(sheet).getByRole('button', { name: /Cerrar/ }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('negative available: no bank percentage and no bar; the sheet explains it', async () => {
    setup({
      ...balance,
      totalCents: -15_000_00,
      availableCents: -15_000_00,
      top: { name: 'Galicia', percent: 97 },
      accountLines: [{ id: 'a1', name: 'Galicia', cents: -15_000_00 }],
    })
    expect(screen.queryByText(/está en Galicia/)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(/Deudas pendientes/)).toHaveTextContent('−$30.000')
    await userEvent.click(screen.getByRole('button', { name: 'Ver cálculo' }))
    expect(screen.getByText('En negativo')).toBeInTheDocument()
  })

  it('hidden amounts are masked in the figure, the debts line and the sheet', async () => {
    const hero = setup(balance)
    await userEvent.click(within(hero).getByRole('button', { name: 'Ocultar montos' }))
    await userEvent.click(screen.getByRole('button', { name: 'Ver cálculo' }))
    const sheet = screen.getByRole('dialog')
    expect(hero).not.toHaveTextContent('30.000')
    expect(sheet).not.toHaveTextContent(/\d\.\d{3}/)
    expect(within(sheet).getAllByLabelText('Monto oculto').length).toBeGreaterThan(3)
  })

  it('says so when what you owe in groups could not be loaded', async () => {
    setup({ ...balance, groupDebtCents: null })
    await userEvent.click(screen.getByRole('button', { name: 'Ver cálculo' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('no está disponible por ahora')
  })

  it('without account lines there is no Ver cálculo', () => {
    setup({ totalCents: 5_000_00, methodCount: 1 })
    expect(screen.queryByRole('button', { name: 'Ver cálculo' })).toBeNull()
  })
})

describe('balanceBreakdown / breakdownShares', () => {
  const acc = (kind: Account['kind'], balanceCents: number, archivedAt: string | null = null) =>
    ({ kind, balanceCents, archivedAt }) as Account

  it('sums non-card balances as available and card debt as a positive magnitude', () => {
    const accounts = [acc('bank', 80_00), acc('cash', 20_00), acc('credit_card', -30_00), acc('credit_card', 5_00), acc('credit_card', -9_00, '2026-01-01')]
    expect(balanceBreakdown(accounts)).toEqual({ availableCents: 100_00, cardDebtCents: 30_00 })
  })

  it('splits proportionally only with debt and a non-negative available amount', () => {
    expect(breakdownShares({ availableCents: 75_00, cardDebtCents: 25_00 })?.availablePercent).toBe(75)
    expect(breakdownShares({ availableCents: 75_00, cardDebtCents: 0 })).toBeNull()
    expect(breakdownShares({ availableCents: -5_00, cardDebtCents: 25_00 })).toBeNull()
    expect(breakdownShares({})).toBeNull()
  })
})

describe('HomeHero: holiday fireworks', () => {
  afterEach(() => vi.useRealTimers())
  const balance: HomeBalance = { totalCents: 635_000_00, methodCount: 2, top: { name: 'Galicia', percent: 97 } }

  it('hangs a decorative fireworks on the card in season (hidden from assistive tech, never takes a tap)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-28T15:00:00Z'))
    const region = setup(balance)
    const fireworks = within(region).getByTestId('new-year-fireworks')
    expect(fireworks).toHaveAttribute('aria-hidden', 'true')
    expect(fireworks).toHaveClass('pointer-events-none', 'absolute')
    expect(fireworks).not.toHaveClass('right-0')
    // The amount, the eye and the link stay as they are.
    expect(screen.getByRole('button', { name: /(Ocultar|Mostrar) montos/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver mis cuentas y saldos' })).toContainElement(screen.getByTestId('hero-figure'))
  })

  it('has no fireworks out of season', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-07T15:00:00Z'))
    setup(balance)
    expect(screen.queryByTestId('new-year-fireworks')).toBeNull()
  })
})

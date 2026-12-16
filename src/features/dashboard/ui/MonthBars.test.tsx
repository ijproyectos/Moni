import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HiddenAmountsContext } from '@/shared/ui/hiddenAmountsContext'
import { MonthBars } from './MonthBars'

const totals = [
  { month: '2026-10-01', incomeCents: 200_000_00, expenseCents: 100_000_00 },
  { month: '2026-11-01', incomeCents: 300_000_00, expenseCents: 150_000_00 },
]

describe('MonthBars', () => {
  it('gives each month a focusable bar with its amounts', () => {
    render(<MonthBars totals={totals} latest="2026-11-01" />)
    expect(
      screen.getByRole('button', { name: 'Octubre: gastos $100.000, ingresos $200.000' }),
    ).toBeInTheDocument()
  })

  it('shows the amounts of the tapped month', async () => {
    render(<MonthBars totals={totals} latest="2026-11-01" />)
    await userEvent.click(screen.getByRole('button', { name: /Noviembre/ }))
    expect(screen.getByText('$150.000')).toBeInTheDocument()
    expect(screen.getByText('$300.000')).toBeInTheDocument()
  })

  it('never leaks amounts when they are hidden', async () => {
    render(
      <HiddenAmountsContext.Provider value={{ hidden: true, toggle: () => undefined }}>
        <MonthBars totals={totals} latest="2026-11-01" />
      </HiddenAmountsContext.Provider>,
    )
    const bar = screen.getByRole('button', { name: 'Octubre: gastos e ingresos ocultos' })
    await userEvent.click(bar)
    expect(screen.queryByText(/\$/)).toBeNull()
  })
})

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { MonthExpensesCard } from './MonthExpensesCard'

const show = (
  expenseCents: number,
  previous?: { daily: { day: string; expenseCents: number; incomeCents: number }[] },
) =>
  render(
    <MemoryRouter>
      <MonthExpensesCard
        month="2026-12-01"
        today="2026-12-15"
        summary={{ expenseCents }}
        previous={previous}
      />
    </MemoryRouter>,
  )
const november = {
  daily: [
    { day: '2026-11-10', expenseCents: 10_000_00, incomeCents: 0 },
    { day: '2026-11-25', expenseCents: 50_000_00, incomeCents: 0 },
  ],
}

describe('MonthExpensesCard', () => {
  it('is one compact row: month, total and chevron, all linking to the report', () => {
    show(10_000_00)
    expect(screen.getByRole('heading', { name: 'Gastos de diciembre' })).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /Ver detalle de los gastos de diciembre/ })
    expect(link).toHaveAttribute('href', '/este-mes')
    expect(link).toHaveTextContent('$10.000')
    expect(screen.queryByText(/Sobre todo en/)).toBeNull()
    expect(link.querySelector('[style*="flex-grow"]')).toBeNull()
  })

  it('compares with the previous month at the same day', () => {
    show(11_200_00, november)
    expect(screen.getByText('12% más que noviembre a esta altura')).toBeInTheDocument()
  })

  it('says less when spending is below the previous month', () => {
    show(9_200_00, november)
    expect(screen.getByText('8% menos que noviembre a esta altura')).toBeInTheDocument()
  })

  it('leaves the comparison out without previous data', () => {
    show(10_000_00)
    expect(screen.queryByText(/a esta altura/)).toBeNull()
  })
})

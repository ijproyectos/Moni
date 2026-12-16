import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HiddenAmountsContext } from '@/shared/ui/hiddenAmountsContext'
import type { CategorySlice } from '../domain/monthSummary'
import { rankCategories } from '../domain/stats'
import { CategorySpending } from './CategorySpending'

const slice = (id: string, amountCents: number): CategorySlice => ({
  categoryId: id,
  name: `Cat ${id}`,
  color: '#2f9e8f',
  icon: 'Users',
  amountCents,
  percent: 0,
})

const SEVEN = [
  slice('a', 700_00),
  slice('b', 600_00),
  slice('c', 500_00),
  slice('d', 400_00),
  slice('e', 300_00),
  slice('f', 200_00),
  slice('g', 100_00),
]

function renderCard(hidden = false, trends?: Map<string, number>) {
  render(
    <HiddenAmountsContext.Provider value={{ hidden, toggle: () => undefined }}>
      <CategorySpending ranked={rankCategories(SEVEN)} trends={trends} />
    </HiddenAmountsContext.Provider>,
  )
  return userEvent.setup()
}

describe('CategorySpending', () => {
  it('lists the top 5 by amount, biggest first, with amounts', () => {
    renderCard()
    const list = screen.getByRole('list', { name: 'Gasto por categoría' })
    const names = within(list)
      .getAllByText(/^Cat [a-g]$/)
      .map((n) => n.textContent)
    expect(names).toEqual(['Cat a', 'Cat b', 'Cat c', 'Cat d', 'Cat e'])
    expect(within(list).getByText('$700')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Otras 2/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByText('Cat f')).toBeNull()
  })

  it('expands "Otras 2" to show the individual smaller categories with amounts', async () => {
    const user = renderCard()
    await user.click(screen.getByRole('button', { name: /Otras 2/ }))
    expect(screen.getByRole('button', { name: /Otras 2/ })).toHaveAttribute('aria-expanded', 'true')
    const rest = screen.getByRole('list', { name: 'Otras 2' })
    expect(within(rest).getByText('Cat f')).toBeInTheDocument()
    expect(within(rest).getByText('$200')).toBeInTheDocument()
    expect(within(rest).getByText('Cat g')).toBeInTheDocument()
    expect(within(rest).getByText('$100')).toBeInTheDocument()
  })

  it('masks every amount when amounts are hidden', async () => {
    const user = renderCard(true)
    await user.click(screen.getByRole('button', { name: /Otras 2/ }))
    expect(screen.queryByText(/\$\d/)).toBeNull()
    expect(screen.getAllByLabelText('Monto oculto').length).toBeGreaterThanOrEqual(8)
  })

  it('keeps the trend chip vs last month', () => {
    renderCard(false, new Map([['a', 25]]))
    expect(screen.getByLabelText('25% más que el mes pasado')).toHaveTextContent('↑ 25%')
  })
})

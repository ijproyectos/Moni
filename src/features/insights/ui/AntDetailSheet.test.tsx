import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AntOccurrence } from '../domain/antDetail'
import type { AntGroup } from '../domain/ants'
import { AntDetailSheet } from './AntDetailSheet'

const group: AntGroup = {
  categoryId: 'c1',
  categoryName: 'Comida',
  color: '#E5533D',
  icon: 'Utensils',
  label: 'Café',
  count: 4,
  totalCents: 12_000_00,
  averageCents: 3_000_00,
  yearlyProjectionCents: 144_000_00,
}
const occ = (id: string, date: string, note: string | null = 'Café'): AntOccurrence => ({
  id,
  date,
  amountCents: 3_000_00,
  note,
})

function renderSheet(occurrences: AntOccurrence[] | null, onClose = vi.fn()) {
  render(
    <AntDetailSheet group={group} occurrences={occurrences} daysObserved={28} periodLabel="noviembre" onClose={onClose} />,
  )
  return onClose
}

describe('AntDetailSheet', () => {
  it('shows the cost, the rhythm, the purchases and the tips', () => {
    renderSheet([
      occ('d', '2026-11-23'),
      occ('c', '2026-11-16'),
      occ('b', '2026-11-09'),
      occ('a', '2026-11-02', 'Bar de la esquina'),
    ])
    expect(screen.getByRole('dialog', { name: 'Café' })).toBeInTheDocument()
    expect(screen.getByText('4 compras en noviembre')).toBeInTheDocument()
    const cost = screen.getByRole('region', { name: 'Cuánto' })
    expect(cost).toHaveTextContent('$144.000')
    expect(cost).toHaveTextContent('$12.000')
    expect(screen.getByRole('region', { name: 'Cada cuánto' })).toHaveTextContent('una vez por semana')
    expect(screen.getByRole('region', { name: 'Cada cuánto' })).toHaveTextContent('Los lunes')
    const when = within(screen.getByRole('region', { name: 'Cuándo' })).getAllByRole('listitem')
    expect(when).toHaveLength(4)
    expect(when[0]).toHaveTextContent('23')
    expect(when[3]).toHaveTextContent('Bar de la esquina')
    expect(screen.getByRole('region', { name: 'Cómo gastar menos' })).toHaveTextContent('termo')
  })

  it('handles a single occurrence', () => {
    renderSheet([occ('a', '2026-11-02')])
    expect(screen.getByRole('region', { name: 'Cada cuánto' })).toHaveTextContent('una sola vez')
  })

  it('handles no occurrences found', () => {
    renderSheet([])
    expect(screen.getByText('No encontramos las compras de este período.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Cada cuánto' })).toBeNull()
  })

  it('keeps the group count while loading', () => {
    renderSheet(null)
    expect(screen.getByText('4 compras en noviembre')).toBeInTheDocument()
  })

  it('closes from the close button', async () => {
    const onClose = renderSheet([occ('a', '2026-11-02')])
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(onClose).toHaveBeenCalled()
  })
})

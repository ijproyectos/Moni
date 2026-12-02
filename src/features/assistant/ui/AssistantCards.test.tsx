import { render, screen } from '@testing-library/react'
import { parseAssistantCards } from '../domain/cards'
import { AssistantCards } from './AssistantCards'

describe('AssistantCards', () => {
  it('draws the budget bars from the computed payload', () => {
    const cards = parseAssistantCards([
      {
        kind: 'budgets',
        data: {
          month: '2026-12',
          over_count: 1,
          budgets: [
            { category: 'Super', amount: 10000, spent: 8500, remaining: 1500, percent: 85, state: 'warning' },
            { category: 'Ocio', amount: 5000, spent: 6000, remaining: -1000, percent: 120, state: 'over' },
          ],
        },
      },
    ])
    render(<AssistantCards cards={cards ?? []} />)
    expect(screen.getByRole('progressbar', { name: 'Super: 85 % del límite' })).toHaveAttribute('aria-valuenow', '85')
    expect(screen.getByRole('progressbar', { name: 'Ocio: 120 % del límite' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByText(/te pasaste/)).toBeInTheDocument()
  })
  it('draws installments and savings', () => {
    const cards = parseAssistantCards([
      {
        kind: 'installments',
        data: {
          active_purchases: 1,
          total_remaining_amount: 3000,
          total_unconfirmed_amount: 1000,
          due_next_30_days: 1000,
          purchases: [{ purchase: 'Heladera', remaining_installments: 3, installments_total: 6, next_installment_amount: 1000, remaining_amount: 3000, unconfirmed_installments: 1, ready_to_confirm_installments: 1 }],
        },
      },
      { kind: 'savings', data: { goals: [{ name: 'Viaje', target: 1000, reserved: 500, percent: 50 }], ahorros: [{ currency: 'ARS', balance: 2000 }] } },
    ])
    render(<AssistantCards cards={cards ?? []} />)
    expect(screen.getByRole('region', { name: 'Tus cuotas' })).toHaveTextContent('Heladera')
    expect(screen.getByRole('progressbar', { name: 'Viaje: 50 % de la meta' })).toBeInTheDocument()
  })
})

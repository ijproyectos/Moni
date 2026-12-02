import { parseAssistantCards } from './cards'

const budgets = {
  kind: 'budgets',
  data: {
    month: '2026-12',
    budget_count: 1,
    over_count: 0,
    budgets: [{ category: 'Super', amount: 10000, spent: 8500, remaining: 1500, percent: 85, state: 'warning' }],
  },
}

describe('parseAssistantCards', () => {
  it('turns the pesos of the tool payload into cents', () => {
    const [card] = parseAssistantCards([budgets]) ?? []
    expect(card).toMatchObject({ kind: 'budgets', budgets: [{ category: 'Super', amount: 1_000_000, spent: 850_000 }] })
  })
  it('parses installments and savings', () => {
    const cards = parseAssistantCards([
      {
        kind: 'installments',
        data: {
          active_purchases: 1,
          total_remaining_amount: 3000,
          total_unconfirmed_amount: 1000,
          due_next_30_days: 1000,
          purchases: [
            { purchase: 'Heladera', remaining_installments: 3, installments_total: 6, next_installment_amount: 1000, remaining_amount: 3000, unconfirmed_installments: 1, ready_to_confirm_installments: 1 },
          ],
        },
      },
      { kind: 'savings', data: { goals_count: 0, goals: [], ahorros: [{ currency: 'ARS', balance: 500 }] } },
    ])
    expect(cards?.map((c) => c.kind)).toEqual(['installments', 'savings'])
  })
  it('drops empty, malformed and unknown cards, and returns undefined when none is left', () => {
    expect(parseAssistantCards(undefined)).toBeUndefined()
    expect(parseAssistantCards([{ kind: 'budgets', data: { ...budgets.data, budgets: [] } }])).toBeUndefined()
    expect(parseAssistantCards([{ kind: 'budgets', data: { month: 'x' } }])).toBeUndefined()
    expect(parseAssistantCards([{ kind: 'other', data: {} }, null, 'x'])).toBeUndefined()
    expect(parseAssistantCards([{ kind: 'savings', data: { goals: [], ahorros: [] } }])).toBeUndefined()
    expect(parseAssistantCards([{ kind: 'other', data: {} }, budgets])).toHaveLength(1)
  })
})

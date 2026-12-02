import type { BudgetStatus } from '@/features/budgets/domain/budget'
import type { Subscription, SubscriptionCharge } from '@/features/subscriptions/domain/subscription'
import { buildSuggestions, detectTopic, priceIncreaseOf, type SuggestionSignals } from './suggestions'

const FALLBACK = ['¿Cuánto gasté este mes?', '¿Qué vence esta semana?']
const today = '2026-12-02'
const budget = (name: string, percent: number, state: BudgetStatus['state'] = 'ok') =>
  ({ budgetId: name, categoryId: name, name, percent, state }) as BudgetStatus
const sub = { id: 's1', name: 'Netflix', status: 'active' } as Subscription
const charge = (dueOn: string, amountCents: number) =>
  ({ id: dueOn, subscriptionId: 's1', dueOn, amountCents, status: 'posted', voidedElsewhere: false }) as SubscriptionCharge
const base: SuggestionSignals = { today }

describe('buildSuggestions', () => {
  it('falls back to the fixed list when there is no signal', () => {
    expect(buildSuggestions(base, [], FALLBACK)).toEqual(FALLBACK)
    expect(buildSuggestions({ ...base, budgets: [budget('Super', 30)], goals: [{ status: 'active' } as never] }, [], FALLBACK)).toEqual(FALLBACK)
  })
  it('asks about the budget closest to its limit, installments to confirm and a price rise', () => {
    const out = buildSuggestions(
      {
        ...base,
        budgets: [budget('Super', 82, 'warning'), budget('Ocio', 110, 'over'), budget('Bus', 10)],
        installmentsToConfirm: 2,
        subscriptions: [sub],
        charges: [charge('2026-11-28', 12000), charge('2026-10-28', 10000)],
      },
      [],
      FALLBACK,
    )
    expect(out).toEqual([
      '¿Cómo voy con mi presupuesto de Ocio?',
      '¿Qué cuotas tengo para confirmar?',
      '¿Por qué subió Netflix?',
    ])
  })
  it('suggests a savings plan only when goals loaded and none is active', () => {
    expect(buildSuggestions({ ...base, goals: [] }, [], FALLBACK)).toEqual(['Armá un plan de ahorro'])
    expect(buildSuggestions({ ...base, goals: undefined }, [], FALLBACK)).toEqual(FALLBACK)
  })
  it('never shows more than 4 chips nor a question already asked', () => {
    const signals: SuggestionSignals = {
      ...base,
      budgets: [budget('Super', 90, 'warning')],
      installmentsToConfirm: 1,
      subscriptions: [sub],
      charges: [charge('2026-11-28', 12000), charge('2026-10-28', 10000)],
      goals: [],
    }
    expect(buildSuggestions(signals, [], FALLBACK)).toHaveLength(4)
    const asked = [{ role: 'user' as const, content: '¿Qué cuotas tengo para confirmar?' }]
    expect(buildSuggestions(signals, asked, FALLBACK)).not.toContain('¿Qué cuotas tengo para confirmar?')
  })
  it('puts follow-ups of the last answered topic first, only with data behind them', () => {
    const messages = [
      { role: 'user' as const, content: '¿Cuánto debo en cuotas?' },
      { role: 'assistant' as const, content: 'Tenés 2 compras en cuotas.' },
    ]
    const withData = buildSuggestions({ ...base, installmentsScheduled: 2 }, messages, FALLBACK)
    expect(withData[0]).toBe('¿Qué cuotas tengo para confirmar?')
    const subs = [
      { role: 'user' as const, content: '¿Cuánto pago de suscripciones?' },
      { role: 'assistant' as const, content: 'Pagás $20.000 por mes.' },
    ]
    expect(buildSuggestions({ ...base, subscriptions: [] }, subs, FALLBACK)).toEqual(FALLBACK)
    expect(buildSuggestions({ ...base, subscriptions: [sub] }, subs, FALLBACK)).toContain('¿Cuáles suscripciones podría pausar?')
  })
})

describe('detectTopic / priceIncreaseOf', () => {
  it('maps words to topics', () => {
    expect(detectTopic('mi presupuesto de Super')).toBe('budgets')
    expect(detectTopic('cuánto debo')).toBe('debts')
    expect(detectTopic('mis metas de ahorro')).toBe('savings')
    expect(detectTopic('hola')).toBeNull()
  })
  it('ignores old or flat charges', () => {
    expect(priceIncreaseOf([sub], [charge('2026-11-01', 12000), charge('2026-10-01', 10000)], today)).toBeNull()
    expect(priceIncreaseOf([sub], [charge('2026-11-28', 10000), charge('2026-10-28', 10000)], today)).toBeNull()
  })
})

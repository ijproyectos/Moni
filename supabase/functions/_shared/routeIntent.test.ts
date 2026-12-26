import { describe, expect, it } from 'vitest'
import {
  classifyRecurring,
  mentionsAmount,
  mentionsUnsupportedFrequency,
  routeIntent,
  type Intent,
} from './routeIntent.ts'

describe('routeIntent', () => {
  const cases: Array<[string, Intent]> = [
    // Expense loading must keep working exactly as before.
    ['almuerzo 2500', 'expense'],
    ['uber 8000', 'expense'],
    ['cobré 50000', 'expense'],
    ['gasté 5000 en el super', 'expense'],
    ['café 1.500', 'expense'],
    ['sueldo 1.200.000', 'expense'],
    ['$5000 nafta', 'expense'],
    ['super 12.000 + farmacia 3000', 'expense'],
    ['gasté cinco lucas en nafta', 'expense'],
    ['pagué dos mil de luz', 'expense'],
    ['me pagaron un palo', 'expense'],
    ['nafta 20k', 'expense'],
    ['como 2500 en el resto', 'expense'],
    // Questions.
    ['¿puedo comprar una tele de 500000?', 'assistant'],
    ['cuánto gasté en comida este mes', 'assistant'],
    ['cuanto gaste en uber', 'assistant'],
    ['Cuántas cuotas me quedan?', 'assistant'],
    ['cuánto me queda para el mes', 'assistant'],
    ['qué onda mis cuotas', 'assistant'],
    ['cómo voy con el presupuesto', 'assistant'],
    ['por qué gasté tanto', 'assistant'],
    ['cuál es mi categoría más cara', 'assistant'],
    ['me alcanza para el alquiler', 'assistant'],
    ['tengo plata para el viaje', 'assistant'],
    ['hay algo raro en mis gastos', 'assistant'],
    ['debo plata este mes', 'assistant'],
    ['resumen', 'assistant'],
    ['balance del mes', 'assistant'],
    ['saldo', 'assistant'],
    ['gastos en comida', 'assistant'],
    ['gastos de la semana', 'assistant'],
    ['dame un resumen de los últimos dos meses', 'assistant'],
    ['uber 8000?', 'assistant'],
    ['gasté 3000 en farmacia, ¿cuánto llevo en salud?', 'assistant'],
    // No amount at all.
    ['hola', 'assistant'],
    ['gracias', 'assistant'],
    ['compré un café', 'assistant'],
    // Edge.
    ['   ', 'expense'],
    ['', 'expense'],
  ]

  it.each(cases)('%j -> %s', (text, expected) => {
    expect(routeIntent(text)).toBe(expected)
  })

  it('does not treat words that merely contain an opener or a number word as one', () => {
    expect(routeIntent('hayas 2500')).toBe('expense') // not the word "hay"
    expect(routeIntent('cualquier cosa')).toBe('assistant') // no amount: assistant by the no-amount rule
    expect(routeIntent('milanesa 3000')).toBe('expense') // "mil" inside a word is not an amount word, the digit is
  })
})

describe('routeIntent: recurring items (opt-in)', () => {
  const on = { recurring: true }

  it.each([
    ['agregá gasto fijo edesur 25000 todos los 10', 'recurring'],
    ['suscripción netflix 9900 mensual', 'recurring'],
    ['Suscripcion Spotify 5000', 'recurring'],
    ['débito automático del gimnasio 18000', 'recurring'],
    ['agregá netflix 9900 todos los meses', 'recurring'],
    ['sumá el alquiler 400000 mensual', 'recurring'],
    ['pagué la luz', 'recurring'],
    ['pagué edesur 24800', 'recurring'],
    ['ya pagué el gas', 'recurring'],
    // Not recurring: plain expenses and ambiguous sentences.
    ['almuerzo 2500', 'expense'],
    ['netflix 9900', 'expense'],
    ['gasté 5000 en el super', 'expense'],
    ['cobré 50000', 'expense'],
    ['uber 8000 todos los días', 'expense'], // frequency alone never creates anything
    ['la cuota mensual 5000', 'expense'],
  ] as Array<[string, Intent]>)('%j -> %s', (text, expected) => {
    expect(routeIntent(text, on)).toBe(expected)
  })

  it('keeps questions on the assistant even when they mention recurring words', () => {
    expect(routeIntent('¿cuánto pago de suscripciones?', on)).toBe('assistant')
    expect(routeIntent('cuánto es mi gasto fijo en luz', on)).toBe('assistant')
    expect(routeIntent('¿pagué la luz?', on)).toBe('assistant')
  })

  it('is off by default (Meta and Twilio route exactly as before)', () => {
    expect(routeIntent('agregá gasto fijo edesur 25000 todos los 10')).toBe('expense')
    expect(routeIntent('pagué la luz')).toBe('assistant')
    expect(routeIntent('pagué edesur 24800')).toBe('expense')
  })
})

describe('classifyRecurring', () => {
  it('tells creation from payment', () => {
    expect(classifyRecurring('agregá gasto fijo edesur 25000 todos los 10')).toBe('create')
    expect(classifyRecurring('suscripción netflix 9900 mensual')).toBe('create')
    expect(classifyRecurring('agregá cuidadora 15000 todos los lunes')).toBe('create') // a weekly frequency with a creation verb
    expect(classifyRecurring('agregá pilates 12000 cada viernes')).toBe('create')
    expect(classifyRecurring('pagué la luz')).toBe('pay')
    expect(classifyRecurring('pagué la suscripción de netflix 9900')).toBe('pay') // a payment, not a creation
    expect(classifyRecurring('almuerzo 2500')).toBeNull()
    expect(classifyRecurring('')).toBeNull()
  })
})

describe('mentionsUnsupportedFrequency / mentionsAmount', () => {
  it('flags fortnightly and daily frequencies, not weekly ones', () => {
    for (const text of [
      'suscripción quincenal 3000',
      'gasto fijo 100 cada dos semanas',
      'gasto fijo 100 cada quince dias',
      'suscripción cafe 500 todos los dias',
      'suscripción diaria 500',
    ]) {
      expect(mentionsUnsupportedFrequency(text)).toBe(true)
    }
    for (const text of [
      'gasto fijo gimnasio 8000 semanal',
      'agregá gasto fijo 5000 por semana',
      'gasto fijo 100 todos los lunes',
      'gasto fijo 100 cada semana',
      'gasto fijo 100 todas las semanas',
    ]) {
      expect(mentionsUnsupportedFrequency(text)).toBe(false)
    }
    expect(mentionsUnsupportedFrequency('gasto fijo edesur 25000 todos los 10')).toBe(false)
    expect(mentionsUnsupportedFrequency('suscripción netflix 9900 mensual')).toBe(false)
  })

  it('detects anything that can be an amount', () => {
    expect(mentionsAmount('suscripción netflix 9900')).toBe(true)
    expect(mentionsAmount('gasto fijo alquiler cuatrocientos mil')).toBe(true)
    expect(mentionsAmount('suscripción netflix')).toBe(false)
  })
})

describe('routeIntent: currency conversion', () => {
  const cases: Array<[string, Intent]> = [
    ['voy a gastar 10 reales en una comida, cuántos pesos serían?', 'convert'],
    ['cuánto son 20 dólares en pesos', 'convert'],
    ['50 libras a pesos', 'convert'],
    ['a cuánto equivalen 100 euros', 'convert'],
    ['Moni, cuánto son 20 usd?', 'convert'],
    ['cuántos reales son 10000 pesos', 'convert'],
    ['convertime 30 euros', 'convert'],
    ['5 reales cuánto es en pesos?', 'convert'],
    // An amount in a foreign currency without a cue is still an expense.
    ['gasté 10 reales en comida', 'expense'],
    ['pagué 20 dólares', 'expense'],
    ['netflix 10 dólares', 'expense'],
    ['20 dólares uber', 'expense'],
    ['compré 50 libras de papas', 'expense'],
    // Questions about the person's own data or without a convertible amount stay with the assistant.
    ['cuánto gasté en dólares este mes?', 'assistant'],
    ['cuánto gasté este mes?', 'assistant'],
    ['cuánto son 500 pesos?', 'assistant'],
    ['dólar tarjeta hoy?', 'assistant'],
  ]

  it.each(cases)('%j -> %s', (text, expected) => {
    expect(routeIntent(text)).toBe(expected)
    // "pagué ..." is a recurring CANDIDATE with the opt-in (the core confirms it and otherwise loads the expense).
    if (!text.startsWith('pagué')) expect(routeIntent(text, { recurring: true })).toBe(expected)
  })

  it('keeps recurring items recurring', () => {
    expect(routeIntent('agregá gasto fijo Netflix 10 dólares todos los meses', { recurring: true })).toBe('recurring')
  })
})

describe('routeIntent assign', () => {
  const sentence = 'categorizá el gasto de Starbucks como viaje Brasil'
  it('is opt-in: without the option the sentence keeps its old route', () => {
    expect(routeIntent(sentence)).toBe('assistant')
    expect(routeIntent('pasá el gasto de starbucks de 12000 al grupo Brasil')).toBe('expense')
  })
  it('routes an assign request when the transport enables it', () => {
    expect(routeIntent(sentence, { assign: true })).toBe('assign')
    expect(routeIntent('pasá el gasto de starbucks de 12000 al grupo Brasil', { assign: true })).toBe('assign')
  })
  it('questions, expenses and recurring items are unaffected', () => {
    expect(routeIntent('¿categorizo el gasto de starbucks como viaje Brasil?', { assign: true })).toBe('assistant')
    expect(routeIntent('starbucks 12000', { assign: true })).toBe('expense')
    expect(routeIntent('agregá gasto fijo edesur 25000 todos los 10', { assign: true, recurring: true })).toBe('recurring')
  })
})

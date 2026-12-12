import { describe, expect, it } from 'vitest'
import { routeIntent, type Intent } from './routeIntent.ts'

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

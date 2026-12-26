import { describe, expect, it } from 'vitest'
import { foldName, matchByName, parseAssignRequest } from './assignExpenseParse.ts'

describe('parseAssignRequest', () => {
  it('reads the canonical sentence (accents, case, wake word)', () => {
    expect(parseAssignRequest('moni categorizá el gasto de Starbucks como viaje Brasil')).toEqual({
      merchant: 'starbucks',
      amountCents: null,
      target: 'brasil',
      targetKind: 'trip',
    })
    expect(parseAssignRequest('Pasá el gasto de STARBUCKS al grupo Brasil.')).toMatchObject({
      merchant: 'starbucks',
      target: 'brasil',
      targetKind: 'group',
    })
  })

  it('without qualifier the destination is resolved later (any)', () => {
    expect(parseAssignRequest('categorizá el gasto de Starbucks como Brasil')).toMatchObject({
      target: 'brasil',
      targetKind: 'any',
    })
  })

  it('reads an amount hint and the "last expense" form', () => {
    expect(parseAssignRequest('categorizá el gasto de starbucks de $12.000 como viaje Brasil')).toMatchObject({
      merchant: 'starbucks',
      amountCents: 1_200_000,
    })
    expect(parseAssignRequest('categorizá mi último gasto como viaje Brasil por favor')).toMatchObject({
      merchant: '',
      target: 'brasil',
    })
  })

  it('works without the word "gasto" only when the destination is qualified', () => {
    expect(parseAssignRequest('categorizá starbucks como viaje brasil')).toMatchObject({ merchant: 'starbucks' })
    expect(parseAssignRequest('categorizá starbucks como brasil')).toBeNull()
  })

  it('leaves everything else alone', () => {
    for (const text of [
      'almuerzo 2500',
      'starbucks 12000',
      'agregá gasto fijo edesur 25000 todos los 10',
      'suscripción netflix como grupo',
      'cuánto gasté en starbucks',
      'hola',
      '',
      'categorizá el gasto como',
    ]) {
      expect(parseAssignRequest(text)).toBeNull()
    }
  })
})

describe('matchByName', () => {
  const items = [
    { id: '1', name: 'Brasil 2026' },
    { id: '2', name: 'Perú' },
    { id: '3', name: 'Brasil' },
  ]
  it('ignores case and accents', () => {
    expect(matchByName(items, 'PERU').map((i) => i.id)).toEqual(['2'])
    expect(foldName('  Perú  ')).toBe('peru')
  })
  it('an exact name wins over partial ones; otherwise partial matches', () => {
    expect(matchByName(items, 'brasil').map((i) => i.id)).toEqual(['3'])
    expect(matchByName(items, 'bras').map((i) => i.id)).toEqual(['1', '3'])
    expect(matchByName(items, 'chile')).toEqual([])
    expect(matchByName(items, '')).toEqual([])
  })
})
